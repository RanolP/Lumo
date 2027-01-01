import type { Expr, Pattern, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Cases } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";

// One step of a pass that rebuilds LIPIR: an expression or a statement with each part it is made of rewritten. A pass
// Handles the nodes it changes and leaves the rest to these.

interface Rewrite {
  readonly expr: (expr: Expr) => Expr;
  readonly type: (type: Type) => Type;
  // A variable, boundary, label or token.
  readonly name: (name: string) => string;
}
interface BlockRewrite extends Rewrite { readonly block: (stmts: readonly Stmt[]) => readonly Stmt[] }

const keepName = (name: string): string => name;
const keepType = (type: Type): Type => type;

const list = (items: readonly Expr[], to: Rewrite): readonly Expr[] => items.map((item) => to.expr(item));
const types = (items: readonly Type[], to: Rewrite): readonly Type[] => items.map((item) => to.type(item));
const owing = (owed: readonly string[] | undefined, to: Rewrite): { readonly owed?: readonly string[] } => owed === undefined ? {} : { owed: owed.map((name) => to.name(name)) };
const alloc = (from: Expr | undefined, to: Rewrite): { readonly alloc?: Expr } => from === undefined ? {} : { alloc: to.expr(from) };

const exprCases: Cases<Expr, (to: Rewrite) => Expr> = {
  var: (expr) => (to) => ({ ...expr, name: to.name(expr.name) }),
  given: (expr) => (to) => ({ ...expr, type: to.type(expr.type) }),
  tag: (expr) => () => expr,
  int: (expr) => () => expr,
  float: (expr) => () => expr,
  empty: (expr) => () => expr,
  record: (expr) => (to) => ({ ...expr, items: list(expr.items, to) }),
  keyed: (expr) => (to) => ({ ...expr, entries: expr.entries.map(({ key, value }) => ({ key, value: to.expr(value) })) }),
  field: (expr) => (to) => ({ ...expr, record: to.expr(expr.record) }),
  slot: (expr) => (to) => ({ ...expr, record: to.expr(expr.record) }),
  new: (expr) => (to) => ({ ...expr, type: to.type(expr.type), value: to.expr(expr.value), ...expr.reuse !== undefined && { reuse: to.expr(expr.reuse) }, ...alloc(expr.alloc, to) }),
  load: (expr) => (to) => ({ ...expr, cell: to.expr(expr.cell) }),
  unroll: (expr) => (to) => ({ ...expr, cell: to.expr(expr.cell) }),
  hole: (expr) => (to) => ({ ...expr, cell: to.expr(expr.cell), type: to.type(expr.type) }),
  closure: (expr) => (to) => ({ ...expr, ...expr.typeArguments !== undefined && { typeArguments: types(expr.typeArguments, to) }, ...expr.environment !== undefined && { environment: list(expr.environment, to) }, ...alloc(expr.alloc, to) }),
  call: (expr) => (to) => ({ ...expr, typeArguments: types(expr.typeArguments, to), evidence: to.expr(expr.evidence), arguments: list(expr.arguments, to), ...owing(expr.owed, to) }),
  callRef: (expr) => (to) => ({ ...expr, callee: to.expr(expr.callee), typeArguments: types(expr.typeArguments, to), evidence: to.expr(expr.evidence), arguments: list(expr.arguments, to), ...owing(expr.owed, to) }),
};

const patternWith = (pattern: Pattern, to: Rewrite): Pattern => {
  if (pattern.kind === "bind") {return { ...pattern, name: to.name(pattern.name), type: to.type(pattern.type) };}
  return pattern.kind === "record" ? { ...pattern, items: pattern.items.map((item) => patternWith(item, to)) } : pattern;
};

const valued = <Item extends { readonly value: Expr }>(stmt: Item, to: Rewrite): Item => ({ ...stmt, value: to.expr(stmt.value) });

const stmtCases: Cases<Stmt, (to: BlockRewrite) => Stmt> = {
  let: (stmt) => (to) => ({ ...stmt, name: to.name(stmt.name), type: to.type(stmt.type), ...stmt.value !== undefined && { value: to.expr(stmt.value) } }),
  assign: (stmt) => (to) => ({ ...valued(stmt, to), name: to.name(stmt.name) }),
  expr: (stmt) => (to) => valued(stmt, to),
  dup: (stmt) => (to) => valued(stmt, to),
  drop: (stmt) => (to) => valued(stmt, to),
  parts: (stmt) => (to) => ({ ...valued(stmt, to), pattern: patternWith(stmt.pattern, to) }),
  dropReuse: (stmt) => (to) => ({ ...valued(stmt, to), token: to.name(stmt.token) }),
  unrollReuse: (stmt) => (to) => ({ ...stmt, name: to.name(stmt.name), type: to.type(stmt.type), cell: to.expr(stmt.cell), token: to.name(stmt.token) }),
  fill: (stmt) => (to) => ({ ...stmt, hole: to.expr(stmt.hole), value: to.expr(stmt.value) }),
  switch: (stmt) => (to) => ({ ...valued(stmt, to), cases: stmt.cases.map(({ pattern, body }) => ({ pattern: patternWith(pattern, to), body: to.block(body) })) }),
  loop: (stmt) => (to) => ({ ...stmt, label: to.name(stmt.label), body: to.block(stmt.body) }),
  break: (stmt) => (to) => ({ ...stmt, label: to.name(stmt.label) }),
  continue: (stmt) => (to) => ({ ...stmt, label: to.name(stmt.label) }),
  return: (stmt) => (to) => valued(stmt, to),
  // A call that a pass turns into another expression returns its value.
  tailcall: (stmt) => (to) => {
    const value = to.expr(stmt.value);
    return value.kind === "call" || value.kind === "callRef" ? { ...stmt, value } : { kind: "return", value };
  },
  catch: (stmt) => (to) => ({ ...stmt, boundary: to.name(stmt.boundary), type: to.type(stmt.type), body: to.block(stmt.body), caught: to.name(stmt.caught), handler: to.block(stmt.handler), ...owing(stmt.owed, to) }),
  abort: (stmt) => (to) => ({ ...stmt, boundary: to.expr(stmt.boundary), value: to.expr(stmt.value) }),
};

const exprWith = (expr: Expr, to: Rewrite): Expr => dispatch(expr, exprCases)(to);
const stmtWith = (stmt: Stmt, to: BlockRewrite): Stmt => dispatch(stmt, stmtCases)(to);

// A statement with only the blocks nested in it rewritten, or only its expressions.
const blocksWith = (stmt: Stmt, block: (stmts: readonly Stmt[]) => readonly Stmt[]): Stmt => stmtWith(stmt, { name: keepName, type: keepType, expr: (expr) => expr, block });
const exprsWith = (stmt: Stmt, expr: (expr: Expr) => Expr): Stmt => stmtWith(stmt, { name: keepName, type: keepType, expr, block: (stmts) => stmts });

export { blocksWith, exprWith, exprsWith, keepName, keepType, stmtWith };
export type { BlockRewrite, Rewrite };
