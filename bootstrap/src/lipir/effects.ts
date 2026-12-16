import type { At, Of, Projection, Scope } from "#src/lipir/projection.ts";
import type { Binder, Expr, Stmt, Type } from "#src/lipir/syntax.ts";
import type { TypedBundleEntry, TypedComput, TypedHandlerCapability, TypedWithHandler } from "#src/typing/typed.ts";
import { bindingsOf, empty, evidenceOf, finish, noEvidence, owedOf, strip, variable } from "#src/lipir/projection.ts";
import { expand, fnMayAbort, operation } from "#src/lipir/types.ts";
import { blockStmts } from "#src/lipir/control.ts";
import { handlersOf } from "#src/with-entries.ts";
import { nameKey } from "#src/effects/variables.ts";
import { typeText } from "#src/lipir/type-text.ts";

// Handlers and with blocks as LIPIR (lipir.typ evidence, abort): a handler is a function of its with's boundary that
// Returns a record of its caps' operation bundles, and a with is a catch around the handlers it installs.

// A clause's named requirements are parameters of its function, as every function's named effects are, and its slot
// Function passes them from the with's required evidence (ltir.typ handler·abort 경계).
const namedEffects = (clause: TypedComput): readonly string[] => clause.kind === "function" ? clause.effects.flatMap((effect) => effect.name === undefined ? [] : [effect.name]) : [];

// The function type a handler or an operation slot has.
const functionType = (projection: Projection, type: Type): Extract<Type, { readonly kind: "fn" }> => {
  const expanded = expand(projection.declarations, type);
  if (expanded.kind !== "fn") {throw new Error(`internal error: ${typeText(type)} is no function type`);}
  return expanded;
};

// A clause written as a plain fn may still abort to its with when its operation is fn! (typing/function.ts lets a clause
// Abort), so in an aborting slot its value is bound with an aborting type, the C form its code has.
const abortingType = (type: TypedComput["type"]): TypedComput["type"] => {
  if (type.kind === "forall") {return { ...type, body: abortingType(type.body) };}
  return type.kind === "function" ? { ...type, aborts: true } : type;
};
const clauseValue = (clause: TypedComput, slotAborts: boolean): TypedComput => slotAborts ? { ...clause, type: abortingType(clause.type) } : clause;

// The slot an operation's clause fills.
const slotOf = (entry: TypedBundleEntry, capability: TypedHandlerCapability, projection: Projection): Extract<Type, { readonly kind: "fn" }> => {
  const cap = projection.lowering.cap(capability);
  const found = cap.kind === "cap" ? operation(projection.declarations, cap, entry.tag) : undefined;
  if (found === undefined) {throw new Error(`internal error: no operation ${capability.capability}.${entry.tag}`);}
  return functionType(projection, found);
};

interface Clause { readonly capability: TypedHandlerCapability; readonly clause: Expr; readonly named: readonly string[]; readonly required: Expr; readonly typeParameters: readonly string[]; readonly alloc?: Expr }

// Where a clause's evidence comes from: the performer's record, by the cap declaration's key, or the with's required
// Evidence.
const clauseSources = (entry: TypedBundleEntry, from: { readonly performer: Expr; readonly required: Expr }): readonly { readonly key: string; readonly value: Expr }[] => (entry.clauseEvidence ?? []).flatMap(({ key, operation: performed, required: position }): { readonly key: string; readonly value: Expr }[] => {
  if (performed !== undefined) {return [{ key, value: { kind: "slot", record: from.performer, key: performed } }];}
  return position === undefined || position < 0 ? [] : [{ key, value: { kind: "field", record: { kind: "load", cell: from.required }, index: position } }];
});

// The evidence a clause's named requirement `key` is passed.
const passed = (sources: readonly { readonly key: string; readonly value: Expr }[], key: string): Expr => {
  const source = sources.find((each) => each.key === key);
  if (source === undefined) {throw new Error(`internal error: a clause's requirement ${key} has no evidence`);}
  return source.value;
};

// A clause may abort through an effect whose cap may abort, as a call of a function with effects may (typing/apply.ts), so
// That call of a clause is checked; the slot keeps its declared type.
const clauseAborts = (slot: Readonly<ReturnType<typeof functionType>>, clause: TypedComput, projection: Projection): boolean => {
  const lowered = projection.lowering.lower(clause.type);
  const type = lowered.kind === "forall" ? lowered.body : lowered;
  return slot.aborts || type.kind !== "fn" || fnMayAbort(projection.declarations, type);
};

// An operation's slot takes the performer's evidence record and the operands; the clause runs on a record of its own
// Effects, drawn from the performer's record by the cap declaration's key or from the with's required evidence.
const adapter = (entry: TypedBundleEntry, { capability, clause, named, required, typeParameters, alloc }: Readonly<Clause>, projection: Projection): Expr => {
  const slot = slotOf(entry, capability, projection);
  const performer: Binder = { name: projection.local("evidence", slot.evidence), type: slot.evidence };
  const operands = slot.parameters.map((type): Binder => ({ name: projection.local("operand", type), type }));
  const sources = clauseSources(entry, { performer: variable(performer.name), required });
  const call: Expr = { kind: "callRef", callee: clause, typeArguments: [], evidence: { kind: "keyed", entries: sources.filter(({ key }) => !named.includes(key)) }, arguments: [...named.map((key) => passed(sources, key)), ...operands.map(({ name }) => variable(name))], aborts: clauseAborts(slot, entry.value, projection) };
  return projection.lift("clause", { parameters: operands, evidence: performer, result: slot.result, aborts: slot.aborts, ...alloc && { alloc }, body: [{ kind: "return", value: call }] }, typeParameters);
};

// How many slot functions of a handler's bundles read its cell of required evidence; each keeps a reference to it.
const requiredReaders = (required: string, bundles: readonly Expr[]): number => bundles.flatMap((bundle) => bundle.kind === "keyed" ? bundle.entries : []).filter(({ value }) => value.kind === "closure" && (value.environment ?? []).some((item) => item.kind === "var" && item.name === required)).length;

// What a handler is made of, under a boundary and a cell of required evidence: the statements that bind its clauses, and
// A bundle per cap, in the order its type lists them. An abort in a clause leaves the boundary, and the clauses'
// Environments come from the handler's Alloc. Slot functions and bundles made in a with's frame are frame cells.
const handlerParts = (node: Of<"handler">, at: { readonly scope: Readonly<Scope>; readonly boundary: Expr; readonly required: string; readonly local: boolean }, projection: Projection): { readonly stmts: readonly Stmt[]; readonly bundles: readonly Expr[] } => {
  const { scope } = at;
  const alloc = node.allocator === undefined ? undefined : evidenceOf(node.allocator, scope);
  const inner: Scope = { ...bindingsOf(scope), loops: new Map(), boundary: at.boundary, typeParameters: scope.typeParameters, ...alloc && { alloc } };
  const stmts: Stmt[] = [];
  const framed = <Item extends Expr>(expr: Item): Item => at.local && (expr.kind !== "closure" || expr.environment !== undefined) ? { ...expr, local: true } : expr;
  const bundles = node.capabilities.map((capability): Expr => framed({
    kind: "keyed",
    entries: capability.entries.map((entry) => {
      const clause = projection.named(clauseValue(entry.value, slotOf(entry, capability, projection).aborts), inner, "clause");
      stmts.push(...clause.stmts);
      return { key: entry.tag, value: framed(adapter(entry, { capability, clause: clause.expr, named: namedEffects(entry.value), required: variable(at.required), typeParameters: scope.typeParameters, ...alloc && !at.local && { alloc } }, projection)) };
    }),
  }));
  return { stmts, bundles };
};

// A handler value is a function of the boundary its with installs it under and the cell of its required evidence, which
// The with fills once every handler of the block is installed, and returns a record of its caps' bundles. It gives up
// Its reference to the cell unless a slot function keeps it.
const handlerExpr = (node: Of<"handler">, scope: Readonly<Scope>, projection: Projection): Expr => {
  const shape = functionType(projection, projection.lowering.lower(node.type));
  const [boundary, required] = shape.parameters.map((type): Binder => ({ name: projection.local("parameter", type), type }));
  const evidence: Binder = { name: projection.local("evidence", shape.evidence), type: shape.evidence };
  const alloc = node.allocator === undefined ? undefined : evidenceOf(node.allocator, scope);
  const { stmts, bundles } = handlerParts(node, { scope, boundary: variable(boundary.name), required: required.name, local: false }, projection);
  const readers = requiredReaders(required.name, bundles);
  const cell = variable(required.name);
  const shares: readonly Stmt[] = readers === 0 ? [{ kind: "drop", value: cell }] : Array.from({ length: readers - 1 }, (): Stmt => ({ kind: "dup", value: cell }));
  return projection.lift("handler", { parameters: [boundary, required], evidence, result: shape.result, aborts: false, ...alloc && { alloc }, body: [...shares, ...stmts, { kind: "return", value: { kind: "record", items: bundles } }] }, scope.typeParameters);
};

// The caps a with installs: a handler written at the with is made in the with's frame (lipir.typ 프레임 셀); another
// Handler value is called with the boundary and the cell, which the call takes a reference to.
const installedCaps = (entry: TypedWithHandler, at: { readonly boundary: Expr; readonly cell: string; readonly scope: Scope }, projection: Projection): { readonly stmts: readonly Stmt[]; readonly value: Expr } => {
  const cell = variable(at.cell);
  const written = strip(entry.handler);
  if (written.kind === "handler") {
    const { stmts, bundles } = handlerParts(written, { scope: at.scope, boundary: at.boundary, required: at.cell, local: true }, projection);
    return { stmts: [...stmts, ...Array.from({ length: requiredReaders(at.cell, bundles) }, (): Stmt => ({ kind: "dup", value: cell }))], value: { kind: "record", items: bundles } };
  }
  const handler = projection.bound(entry.handler, at.scope, "handler");
  return { stmts: [...handler.stmts, { kind: "dup", value: cell }], value: { kind: "callRef", callee: handler.expr, typeArguments: [], evidence: noEvidence, arguments: [at.boundary, cell], aborts: false } };
};

// The handlers installed so far: their statements, the scope they leave, and each one's cell of required evidence with
// The types of what it holds and the record of caps it returned, which the with declares before its catch and drops
// After it.
interface Installed { readonly stmts: readonly Stmt[]; readonly scope: Scope; readonly required: readonly { readonly entry: TypedWithHandler; readonly cell: string; readonly holds: readonly Type[] }[]; readonly held: readonly Binder[] }

// A variable for each instance a handler installs, by the evidence the checker resolved to it, and each capability
// Variable the with binds, as the instance it stands for.
const instanceLocals = (entry: TypedWithHandler, caps: readonly Type[], projection: Projection): { readonly locals: readonly (readonly [string, Binder])[]; readonly named: readonly (readonly [string, Expr])[] } => {
  const locals = entry.instances.map((id, index) => [id, { name: projection.local("instance", caps[index]), type: caps[index] }] as const);
  const named = entry.bindings.map((binding) => {
    const local = new Map(locals).get(binding.evidence);
    if (local === undefined) {throw new Error(`internal error: ${binding.name} names no installed instance`);}
    return [nameKey(binding.name), variable(local.name)] as const;
  });
  return { locals, named };
};

// Each installed instance is a variable of the with's body, found by the evidence the checker resolved to it; a
// Capability variable stands for one of them.
const install = (entry: TypedWithHandler, { boundary, installed: before }: { readonly boundary: Expr; readonly installed: Installed }, projection: Projection): Installed => {
  const shape = functionType(projection, projection.lowering.lower(entry.handler.type));
  const [cellType, records] = [shape.parameters[1], expand(projection.declarations, shape.result)];
  const caps = records.kind === "record" ? records.items : [];
  const [cell, installed] = [projection.local("required", cellType), projection.local("installed", shape.result)];
  const { locals, named } = instanceLocals(entry, caps, projection);
  const made = installedCaps(entry, { boundary, cell, scope: before.scope }, projection);
  const stmts: readonly Stmt[] = [
    { kind: "assign", name: cell, value: { kind: "new", type: cellType, value: { kind: "record", items: entry.required.map(() => empty) }, local: true } },
    ...made.stmts,
    { kind: "assign", name: installed, value: made.value },
    ...locals.map(([, local], index): Stmt => ({ kind: "let", name: local.name, type: local.type, value: { kind: "field", record: variable(installed), index } })),
  ];
  const scope: Scope = { ...before.scope, evidence: new Map([...before.scope.evidence, ...locals.map(([id, local]) => [id, variable(local.name)] as const)]), capabilities: new Map([...before.scope.capabilities, ...named]) };
  const held = cellType.kind === "cell" && cellType.body.kind === "record" ? cellType.body.items : [];
  return { stmts: [...before.stmts, ...stmts], scope, required: [...before.required, { entry, cell, holds: held }], held: [...before.held, { name: cell, type: cellType }, { name: installed, type: shape.result }] };
};

// Once every handler of a block is installed, each one's cell of required evidence is filled.
const requiredFills = (installed: Readonly<Installed>): readonly Stmt[] => installed.required.flatMap(({ entry, cell, holds }) => entry.required.map((id, index): Stmt => ({ kind: "fill", hole: { kind: "hole", cell: variable(cell), index, type: holds[index] }, value: evidenceOf(id, installed.scope) })));

// A with's handlers install in written order under one boundary, so an abort in any clause ends the whole block; each
// Handler sees the caps of the ones before it, and its required evidence may name any handler of the block. The cells of
// Required evidence and the installed caps outlive the catch, so an abort to this boundary leaves them to drop after it
// And one that passes it drops them.
const withStmts = (node: Of<"with">, at: Readonly<At>, projection: Projection): readonly Stmt[] => {
  const handlers = handlersOf(node.entries);
  if (handlers.length === 0) {return blockStmts(node, at, projection);}
  const type = projection.lowering.lower(node.type);
  const [boundary, caught, result] = [projection.local("boundary", { kind: "boundary", value: type }), projection.local("caught", type), projection.local("result", type)];
  let installed: Installed = { stmts: [], scope: { ...at.scope, owed: [] }, required: [], held: [] };
  for (const entry of handlers) {installed = install(entry, { boundary: variable(boundary), installed }, projection);}
  const owed = [...owedOf(node.abortOwed, at.scope), ...installed.held.map(({ name }) => name)];
  return [
    ...[{ name: result, type }, ...installed.held].map(({ name, type: held }): Stmt => ({ kind: "let", name, type: held })),
    { kind: "catch", boundary, type, body: [...installed.stmts, ...requiredFills(installed), ...blockStmts(node, { dest: { kind: "assign", name: result }, scope: installed.scope }, projection)], caught, handler: [{ kind: "assign", name: result, value: variable(caught) }], ...owed.length > 0 && { owed } },
    ...installed.held.map(({ name }): Stmt => ({ kind: "drop", value: variable(name) })),
    ...finish(at.dest, variable(result)),
  ];
};

export { handlerExpr, withStmts };
