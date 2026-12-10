import type { At, Of, Projection, Scope } from "#src/lipir/projection.ts";
import type { Binder, Expr, Stmt, Type } from "#src/lipir/syntax.ts";
import type { TypedBundleEntry, TypedComput, TypedHandlerCapability, TypedWithHandler } from "#src/typing/typed.ts";
import { empty, evidenceOf, finish, noEvidence, owedOf, variable } from "#src/lipir/projection.ts";
import { expand, operation } from "#src/lipir/types.ts";
import type { EffectReference } from "#src/syntax.ts";
import { blockStmts } from "#src/lipir/control.ts";
import { handlersOf } from "#src/with-entries.ts";
import { typeText } from "#src/lipir/type-text.ts";

// Handlers and with blocks as LIPIR (lipir.typ evidence, abort): a handler is a function of its with's boundary that
// Returns a record of its caps' operation bundles, and a with is a catch around the handlers it installs.

// A handler clause takes its named requirements from its with, as evidence, so they are not parameters of its function.
const unnamed = (effects: readonly EffectReference[]): readonly EffectReference[] => effects.filter((effect) => effect.name === undefined);
const clauseFunction = (clause: TypedComput): TypedComput => {
  if (clause.kind !== "function") {return clause;}
  return { ...clause, effects: unnamed(clause.effects), type: clause.type.kind === "function" ? { ...clause.type, effects: unnamed(clause.type.effects) } : clause.type };
};

// The function type a handler or an operation slot has.
const functionType = (projection: Projection, type: Type): Extract<Type, { readonly kind: "fn" }> => {
  const expanded = expand(projection.declarations, type);
  if (expanded.kind !== "fn") {throw new Error(`internal error: ${typeText(type)} is no function type`);}
  return expanded;
};

interface Clause { readonly capability: TypedHandlerCapability; readonly clause: Expr; readonly required: Expr; readonly typeParameters: readonly string[]; readonly alloc?: Expr }

// An operation's slot takes the performer's evidence record and the operands; the clause runs on a record of its own
// Effects, drawn from the performer's record by the cap declaration's key or from the with's required evidence.
const adapter = (entry: TypedBundleEntry, { capability, clause, required, typeParameters, alloc }: Readonly<Clause>, projection: Projection): Expr => {
  const cap = projection.lowering.cap(capability);
  const found = cap.kind === "cap" ? operation(projection.declarations, cap, entry.tag) : undefined;
  if (found === undefined) {throw new Error(`internal error: no operation ${capability.capability}.${entry.tag}`);}
  const slot = functionType(projection, found);
  const performer: Binder = { name: projection.local("evidence", slot.evidence), type: slot.evidence };
  const operands = slot.parameters.map((type): Binder => ({ name: projection.local("operand", type), type }));
  const sources = (entry.clauseEvidence ?? []).flatMap(({ key, operation: performed, required: position }): { readonly key: string; readonly value: Expr }[] => {
    if (performed !== undefined) {return [{ key, value: { kind: "slot", record: variable(performer.name), key: performed } }];}
    return position === undefined || position < 0 ? [] : [{ key, value: { kind: "field", record: { kind: "load", cell: required }, index: position } }];
  });
  const call: Expr = { kind: "callRef", callee: clause, typeArguments: [], evidence: { kind: "keyed", entries: sources }, arguments: operands.map(({ name }) => variable(name)), aborts: slot.aborts };
  return projection.lift("clause", { parameters: operands, evidence: performer, result: slot.result, aborts: slot.aborts, ...alloc && { alloc }, body: [{ kind: "return", value: call }] }, typeParameters);
};

// Each adapter that reads the cell of required evidence keeps a reference to it, and the handler gives up its own.
const requiredShares = (required: string, bundles: readonly Expr[]): readonly Stmt[] => {
  const readers = bundles.flatMap((bundle) => bundle.kind === "keyed" ? bundle.entries : []).filter(({ value }) => value.kind === "closure" && (value.environment ?? []).some((item) => item.kind === "var" && item.name === required));
  const cell = variable(required);
  return readers.length === 0 ? [{ kind: "drop", value: cell }] : readers.slice(1).map((): Stmt => ({ kind: "dup", value: cell }));
};

// A handler is a function of the boundary its with installs it under and the cell of its required evidence, which the
// With fills once every handler of the block is installed. It returns a record of its caps' bundles, in the order its
// Type lists them; an abort in a clause leaves the boundary. Its clauses' environments come from its Alloc.
const handlerExpr = (node: Of<"handler">, scope: Readonly<Scope>, projection: Projection): Expr => {
  const shape = functionType(projection, projection.lowering.lower(node.type));
  const [boundary, required] = shape.parameters.map((type): Binder => ({ name: projection.local("parameter", type), type }));
  const evidence: Binder = { name: projection.local("evidence", shape.evidence), type: shape.evidence };
  const alloc = node.allocator === undefined ? undefined : evidenceOf(node.allocator, scope);
  const inner: Scope = { env: scope.env, loops: new Map(), boundary: variable(boundary.name), typeParameters: scope.typeParameters, ...alloc && { alloc } };
  const stmts: Stmt[] = [];
  const bundles = node.capabilities.map((capability): Expr => ({
    kind: "keyed",
    entries: capability.entries.map((entry) => {
      const clause = projection.named(clauseFunction(entry.value), inner, "clause");
      stmts.push(...clause.stmts);
      return { key: entry.tag, value: adapter(entry, { capability, clause: clause.expr, required: variable(required.name), typeParameters: scope.typeParameters, ...alloc && { alloc } }, projection) };
    }),
  }));
  return projection.lift("handler", { parameters: [boundary, required], evidence, result: shape.result, aborts: false, ...alloc && { alloc }, body: [...requiredShares(required.name, bundles), ...stmts, { kind: "return", value: { kind: "record", items: bundles } }] }, scope.typeParameters);
};

// The handlers installed so far: their statements, the scope they leave, and each one's cell of required evidence with
// The types of what it holds and the record of caps it returned, which the with declares before its catch and drops
// After it.
interface Installed { readonly stmts: readonly Stmt[]; readonly scope: Scope; readonly required: readonly { readonly entry: TypedWithHandler; readonly cell: string; readonly holds: readonly Type[] }[]; readonly held: readonly Binder[] }

// A variable for each instance a handler installs, by the evidence the checker resolved to it, and each capability
// Variable the with binds, as the instance it stands for.
const instanceLocals = (entry: TypedWithHandler, caps: readonly Type[], projection: Projection): { readonly locals: readonly (readonly [string, Binder])[]; readonly named: readonly (readonly [string, Expr])[] } => {
  const locals = entry.instances.map((id, index) => [`evidence:${id}`, { name: projection.local("instance", caps[index]), type: caps[index] }] as const);
  const named = entry.bindings.map((binding) => {
    const local = new Map(locals).get(`evidence:${binding.evidence}`);
    if (local === undefined) {throw new Error(`internal error: ${binding.name} names no installed instance`);}
    return [binding.name, variable(local.name)] as const;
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
  const handler = projection.bound(entry.handler, before.scope, "handler");
  const { locals, named } = instanceLocals(entry, caps, projection);
  const stmts: readonly Stmt[] = [
    ...handler.stmts,
    { kind: "assign", name: cell, value: { kind: "new", type: cellType, value: { kind: "record", items: entry.required.map(() => empty) } } },
    { kind: "dup", value: variable(cell) },
    { kind: "assign", name: installed, value: { kind: "callRef", callee: handler.expr, typeArguments: [], evidence: noEvidence, arguments: [boundary, variable(cell)], aborts: false } },
    ...locals.map(([, local], index): Stmt => ({ kind: "let", name: local.name, type: local.type, value: { kind: "field", record: variable(installed), index } })),
  ];
  const scope: Scope = { ...before.scope, env: new Map([...before.scope.env, ...locals.map(([key, local]) => [key, variable(local.name)] as const), ...named]) };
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
