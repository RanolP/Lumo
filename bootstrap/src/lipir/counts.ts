import type { Binder, Expr, LipirFunction, Pattern, Stmt, Type } from "#src/lipir/syntax.ts";
import { exprChildren, patternsOf, stmtParts } from "#src/lipir/names.ts";
import type { Declared } from "#src/lipir/types.ts";
import { expand } from "#src/lipir/types.ts";

// What the passes over dup and drop ask of LIPIR (lipir.typ 읽기만 하는 값).

type CallExpr = Extract<Expr, { readonly kind: "call" | "callRef" }>;

const typedBinds = (pattern: Pattern): readonly Binder[] => {
  if (pattern.kind === "bind") {return [pattern];}
  return pattern.kind === "record" ? pattern.items.flatMap((item) => typedBinds(item)) : [];
};

// The variables a statement and the blocks nested in it declare.
const declaredIn = (stmt: Stmt): readonly Binder[] => {
  if (stmt.kind === "let" || stmt.kind === "unrollReuse") {return [stmt];}
  const caught: readonly Binder[] = stmt.kind === "catch" ? [{ name: stmt.boundary, type: { kind: "boundary", value: stmt.type } }, { name: stmt.caught, type: stmt.type }] : [];
  return [...caught, ...patternsOf(stmt).flatMap((pattern) => typedBinds(pattern)), ...stmtParts(stmt).blocks.flat().flatMap((inner) => declaredIn(inner))];
};

/**
 * The type of every variable a function declares; projection names each once.
 * @param {LipirFunction} item The function.
 * @returns {ReadonlyMap<string, Type>} The types by name.
 */
const variableTypes = (item: Readonly<LipirFunction>): ReadonlyMap<string, Type> => {
  const binders = [...item.environment ?? [], item.evidence, ...item.parameters, ...item.body.flatMap((stmt) => declaredIn(stmt))];
  return new Map(binders.map(({ name, type }) => [name, type]));
};

/**
 * Whether a type's values hold nothing that is counted, so counting one does nothing.
 * @param {Declared} declarations The program's declarations.
 * @param {Type} type The type.
 * @returns {boolean} Whether dup and drop of its values do nothing.
 */
const plain = (declarations: Readonly<Declared>, type: Type): boolean => {
  const expanded = expand(declarations, type);
  if (expanded.kind === "int" || expanded.kind === "float" || expanded.kind === "tag" || expanded.kind === "never") {return true;}
  return (expanded.kind === "record" || expanded.kind === "union") && expanded.items.every((item) => plain(declarations, item));
};

const isVariable = (expr: Expr, name: string): boolean => expr.kind === "var" && expr.name === name;
const isCall = (expr: Expr): expr is CallExpr => expr.kind === "call" || expr.kind === "callRef";

// How often evaluating an expression gives up a reference `name` holds. Reading a field, a slot or what a cell holds
// Gives up none, and neither does an operand its callee only reads.
const taken = (expr: Expr, name: string): number => {
  if (expr.kind === "var") {return expr.name === name ? 1 : 0;}
  if (expr.kind === "field" || expr.kind === "slot" || expr.kind === "load" || expr.kind === "hole") {
    const [inner] = exprChildren(expr);
    return inner.kind === "var" ? 0 : taken(inner, name);
  }
  const left = isCall(expr) ? [...expr.kind === "callRef" ? [expr.callee] : [], expr.evidence, ...expr.arguments.filter((_argument, at) => expr.read?.includes(at) !== true)] : exprChildren(expr);
  return left.reduce((count, child) => count + taken(child, name), 0);
};

// How often a statement itself, without the blocks nested in it, gives up a reference `name` holds.
const takenBy = (stmt: Stmt, name: string): number => {
  if (stmt.kind === "dup" || (stmt.kind === "switch" || stmt.kind === "parts") && stmt.reads === true) {return 0;}
  return stmtParts(stmt).exprs.reduce((count, expr) => count + taken(expr, name), 0);
};

export { isCall, isVariable, plain, takenBy, typedBinds, variableTypes };
export type { CallExpr };
