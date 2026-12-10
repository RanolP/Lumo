import type { At, Of, Projection, Scope } from "#src/lipir/projection.ts";
import type { Expr, Stmt } from "#src/lipir/syntax.ts";
import type { TypedBundleEntry, TypedComput, TypedWithHandler } from "#src/typing/typed.ts";
import { empty, evidenceOf, finish, noEvidence, variable } from "#src/lipir/projection.ts";
import { blockStmts } from "#src/lipir/control.ts";
import { handlersOf } from "#src/with-entries.ts";

// Handlers and with blocks as LIPIR (lipir.typ evidence, abort): a handler is a function of its with's boundary that
// Returns a record of its caps' operation bundles, and a with is a catch around the handlers it installs.

// A handler clause takes its named requirements from its with, as evidence, so they are not parameters of its function.
const clauseFunction = (clause: TypedComput): TypedComput => clause.kind === "function" ? { ...clause, effects: clause.effects.filter((effect) => effect.name === undefined) } : clause;

interface Clause { readonly capability: string; readonly clause: Expr; readonly required: Expr }

// An operation's slot takes the performer's evidence record and the operands; the clause runs on a record of its own
// Effects, drawn from the performer's record by the cap declaration's key or from the with's required evidence.
const adapter = (entry: TypedBundleEntry, { capability, clause, required }: Readonly<Clause>, projection: Projection): Expr => {
  const performer = projection.fresh("evidence");
  const operands = Array.from({ length: projection.arity(capability, entry.tag) }, () => projection.fresh("operand"));
  const sources = (entry.clauseEvidence ?? []).flatMap(({ key, operation, required: position }): { readonly key: string; readonly value: Expr }[] => {
    if (operation !== undefined) {return [{ key, value: { kind: "slot", record: variable(performer), key: operation } }];}
    return position === undefined || position < 0 ? [] : [{ key, value: { kind: "field", record: { kind: "load", cell: required }, index: position } }];
  });
  const aborts = entry.value.kind !== "function" || entry.value.aborts;
  const call: Expr = { kind: "callRef", callee: clause, evidence: { kind: "keyed", entries: sources }, arguments: operands.map((name) => variable(name)), aborts };
  return projection.lift("clause", { parameters: operands, evidence: performer, body: [{ kind: "return", value: call }] });
};

// A handler is a function of the boundary its with installs it under and the cell of its required evidence, which the
// With fills once every handler of the block is installed. It returns a record of its caps' bundles, in the order its
// Type lists them; an abort in a clause leaves the boundary.
const handlerExpr = (node: Of<"handler">, scope: Readonly<Scope>, projection: Projection): Expr => {
  const [boundary, required, evidence] = [projection.fresh("boundary"), projection.fresh("required"), projection.fresh("evidence")];
  const inner: Scope = { env: scope.env, loops: new Map(), boundary: variable(boundary) };
  const stmts: Stmt[] = [];
  const bundles = node.capabilities.map((capability): Expr => ({
    kind: "keyed",
    entries: capability.entries.map((entry) => {
      const clause = projection.named(clauseFunction(entry.value), inner, "clause");
      stmts.push(...clause.stmts);
      return { key: entry.tag, value: adapter(entry, { capability: capability.capability, clause: clause.expr, required: variable(required) }, projection) };
    }),
  }));
  return projection.lift("handler", { parameters: [boundary, required], evidence, body: [...stmts, { kind: "return", value: { kind: "record", items: bundles } }] });
};

interface Installed { readonly stmts: readonly Stmt[]; readonly scope: Scope; readonly required: readonly { readonly entry: TypedWithHandler; readonly cell: string }[] }

// Each installed instance is a variable of the with's body, found by the evidence the checker resolved to it; a
// Capability variable stands for one of them.
const install = (entry: TypedWithHandler, { boundary, installed: before }: { readonly boundary: Expr; readonly installed: Installed }, projection: Projection): Installed => {
  const [cell, installed] = [projection.fresh("required"), projection.fresh("installed")];
  const handler = projection.bound(entry.handler, before.scope, "handler");
  const locals = entry.instances.map((id) => [`evidence:${id}`, projection.fresh("instance")] as const);
  const named = entry.bindings.map((binding) => {
    const local = new Map(locals).get(`evidence:${binding.evidence}`);
    if (local === undefined) {throw new Error(`internal error: ${binding.name} names no installed instance`);}
    return [binding.name, variable(local)] as const;
  });
  const stmts: readonly Stmt[] = [
    { kind: "let", name: cell, value: { kind: "new", value: { kind: "record", items: entry.required.map(() => empty) } } },
    ...handler.stmts,
    { kind: "let", name: installed, value: { kind: "callRef", callee: handler.expr, evidence: noEvidence, arguments: [boundary, variable(cell)], aborts: false } },
    ...locals.map(([, local], index): Stmt => ({ kind: "let", name: local, value: { kind: "field", record: variable(installed), index } })),
  ];
  const scope: Scope = { ...before.scope, env: new Map([...before.scope.env, ...locals.map(([key, local]) => [key, variable(local)] as const), ...named]) };
  return { stmts: [...before.stmts, ...stmts], scope, required: [...before.required, { entry, cell }] };
};

// A with's handlers install in written order under one boundary, so an abort in any clause ends the whole block; each
// Handler sees the caps of the ones before it, and its required evidence may name any handler of the block.
const withStmts = (node: Of<"with">, at: Readonly<At>, projection: Projection): readonly Stmt[] => {
  const handlers = handlersOf(node.entries);
  if (handlers.length === 0) {return blockStmts(node, at, projection);}
  const [boundary, caught] = [projection.fresh("boundary"), projection.fresh("caught")];
  let installed: Installed = { stmts: [], scope: at.scope, required: [] };
  for (const entry of handlers) {installed = install(entry, { boundary: variable(boundary), installed }, projection);}
  const fills = installed.required.flatMap(({ entry, cell }) => entry.required.map((id, index): Stmt => ({ kind: "fill", hole: { kind: "hole", cell: variable(cell), index }, value: evidenceOf(id, installed.scope) })));
  const body = [...installed.stmts, ...fills, ...blockStmts(node, { ...at, scope: installed.scope }, projection)];
  return [{ kind: "catch", boundary, body, caught, handler: finish(at.dest, variable(caught)) }];
};

export { handlerExpr, withStmts };
