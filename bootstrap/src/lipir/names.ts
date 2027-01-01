import type { Expr, Pattern, Stmt } from "#src/lipir/syntax.ts";
import type { Cases } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";

// The variables a LIPIR fragment reads and the ones it declares. Projection names every variable once, so a body's
// Free variables are the ones it reads and does not declare.

const none = (): readonly Expr[] => [];

const childCases: Cases<Expr, readonly Expr[]> = {
  var: none,
  given: none,
  tag: none,
  int: none,
  float: none,
  empty: none,
  record: (expr) => expr.items,
  keyed: (expr) => expr.entries.map(({ value }) => value),
  field: (expr) => [expr.record],
  slot: (expr) => [expr.record],
  new: (expr) => [expr.value, ...[expr.reuse, expr.alloc].filter((part) => part !== undefined)],
  load: (expr) => [expr.cell],
  unroll: (expr) => [expr.cell],
  hole: (expr) => [expr.cell],
  closure: (expr) => [...expr.environment ?? [], ...expr.alloc === undefined ? [] : [expr.alloc]],
  call: (expr) => [expr.evidence, ...expr.arguments],
  callRef: (expr) => [expr.callee, expr.evidence, ...expr.arguments],
};

const exprChildren = (expr: Expr): readonly Expr[] => dispatch(expr, childCases);

const patternBinds = (pattern: Pattern): readonly string[] => {
  if (pattern.kind === "bind") {return [pattern.name];}
  return pattern.kind === "record" ? pattern.items.flatMap((item) => patternBinds(item)) : [];
};

// The expressions a statement evaluates directly and the statement lists nested in it.
interface Parts { readonly exprs: readonly Expr[]; readonly blocks: readonly (readonly Stmt[])[] }

const valueParts = (stmt: { readonly value: Expr }): Parts => ({ exprs: [stmt.value], blocks: [] });
const noParts = (): Parts => ({ exprs: [], blocks: [] });

const partCases: Cases<Stmt, Parts> = {
  let: (stmt) => ({ exprs: stmt.value === undefined ? [] : [stmt.value], blocks: [] }),
  assign: valueParts,
  expr: valueParts,
  dup: valueParts,
  drop: valueParts,
  parts: valueParts,
  dropReuse: valueParts,
  unrollReuse: (stmt) => ({ exprs: [stmt.cell], blocks: [] }),
  return: valueParts,
  tailcall: valueParts,
  fill: (stmt) => ({ exprs: [stmt.hole, stmt.value], blocks: [] }),
  abort: (stmt) => ({ exprs: [stmt.boundary, stmt.value], blocks: [] }),
  switch: (stmt) => ({ exprs: [stmt.value], blocks: stmt.cases.map(({ body }) => body) }),
  loop: (stmt) => ({ exprs: [], blocks: [stmt.body] }),
  catch: (stmt) => ({ exprs: [], blocks: [stmt.body, stmt.handler] }),
  break: noParts,
  continue: noParts,
};

const stmtParts = (stmt: Stmt): Parts => dispatch(stmt, partCases);

const exprUses = (expr: Expr): readonly string[] => [...expr.kind === "var" ? [expr.name] : [], ...exprChildren(expr).flatMap((child) => exprUses(child))];

// The patterns a statement matches a value with.
const patternsOf = (stmt: Stmt): readonly Pattern[] => {
  if (stmt.kind === "switch") {return stmt.cases.map(({ pattern }) => pattern);}
  return stmt.kind === "parts" ? [stmt.pattern] : [];
};

const declaredBy = (stmt: Stmt): readonly string[] => {
  if (stmt.kind === "let") {return [stmt.name];}
  if (stmt.kind === "dropReuse") {return [stmt.token];}
  if (stmt.kind === "unrollReuse") {return [stmt.name, stmt.token];}
  if (stmt.kind === "catch") {return [stmt.boundary, stmt.caught];}
  return patternsOf(stmt).flatMap((pattern) => patternBinds(pattern));
};

const stmtUses = (stmt: Stmt): readonly string[] => {
  const { exprs, blocks } = stmtParts(stmt);
  return [...exprs.flatMap((expr) => exprUses(expr)), ...blocks.flat().flatMap((inner) => stmtUses(inner))];
};

const stmtDeclares = (stmt: Stmt): readonly string[] => [...declaredBy(stmt), ...stmtParts(stmt).blocks.flat().flatMap((inner) => stmtDeclares(inner))];

/**
 * The variables a body reads without declaring them, in the order it first reads them.
 * @param {readonly Stmt[]} body The body.
 * @param {readonly string[]} bound The names its function binds as parameters.
 * @returns {readonly string[]} The free variables.
 */
const freeVariables = (body: readonly Stmt[], bound: readonly string[]): readonly string[] => {
  const declared = new Set([...bound, ...body.flatMap((stmt) => stmtDeclares(stmt))]);
  return [...new Set(body.flatMap((stmt) => stmtUses(stmt)))].filter((name) => !declared.has(name));
};

// Every expression in a list of statements, with the ones nested in it.
const exprsIn = (stmts: readonly Stmt[]): readonly Expr[] => {
  const within = (expr: Expr): readonly Expr[] => [expr, ...exprChildren(expr).flatMap((child) => within(child))];
  return stmts.flatMap((stmt) => {
    const { exprs, blocks } = stmtParts(stmt);
    return [...exprs.flatMap((expr) => within(expr)), ...exprsIn(blocks.flat())];
  });
};

// Whether no path leaves a block at its end.
const leaves = (stmts: readonly Stmt[]): boolean => {
  const last = stmts.at(-1);
  if (last?.kind === "switch") {return last.cases.every(({ body }) => leaves(body));}
  return last !== undefined && ["return", "tailcall", "abort", "break", "continue"].includes(last.kind);
};

const usesOf = (expr: Expr): ReadonlySet<string> => new Set(exprUses(expr));

export { exprChildren, exprsIn, freeVariables, leaves, patternBinds, patternsOf, stmtParts, usesOf };
