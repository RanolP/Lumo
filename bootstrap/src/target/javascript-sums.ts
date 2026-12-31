import type { Expr, LipirFunction, Pattern, Program, Stmt, Type } from "#src/lipir/syntax.ts";
import { exprChildren, stmtParts } from "#src/lipir/names.ts";
import { declared } from "#src/lipir/types.ts";
import { sumRepresentation } from "#src/target/sum-types.ts";

const typeChildren = (type: Type): readonly Type[] => {
  switch (type.kind) {
    case "union": case "record": {return type.items;}
    case "named": case "cap": {return type.args;}
    case "keyed": {return type.entries.map(({ type: entry }) => entry);}
    case "fn": {return [type.evidence, ...type.parameters, type.result];}
    case "cell": case "forall": {return [type.body];}
    case "boundary": case "hole": {return [type.value];}
    case "token": {return [type.cell];}
    case "int": case "float": case "builtin": case "never": case "var": case "tag": {return [];}
    default: {return type satisfies never;}
  }
};

const patternTypes = (pattern: Pattern): readonly Type[] => {
  if (pattern.kind === "bind") {return [pattern.type];}
  return pattern.kind === "record" ? pattern.items.flatMap((item) => patternTypes(item)) : [];
};

const expressionTypes = (expr: Expr): readonly Type[] => {
  const children = exprChildren(expr).flatMap((part) => expressionTypes(part));
  if (expr.kind === "new" || expr.kind === "hole") {return [expr.type, ...children];}
  return "typeArguments" in expr ? [...expr.typeArguments ?? [], ...children] : children;
};

const statementTypes = (stmt: Stmt): readonly Type[] => {
  const { exprs, blocks } = stmtParts(stmt);
  const nested = [...exprs.flatMap((expr) => expressionTypes(expr)), ...blocks.flatMap((block) => block.flatMap((part) => statementTypes(part)))];
  if (stmt.kind === "switch") {return [...stmt.cases.flatMap(({ pattern }) => patternTypes(pattern)), ...nested];}
  return "type" in stmt ? [stmt.type, ...nested] : nested;
};

const functionTypes = (item: Readonly<LipirFunction>): readonly Type[] => [
  item.result,
  ...[item.evidence, ...item.environment ?? [], ...item.parameters].map(({ type }) => type),
  ...item.body.flatMap((stmt) => statementTypes(stmt)),
];

const checkJavaScriptSums = (program: Readonly<Program>): void => {
  const declarations = declared(program);
  const seen = new WeakSet<Type>();
  const check = (type: Type): void => {
    if (seen.has(type)) {return;}
    seen.add(type);
    if (type.kind === "union") {sumRepresentation(declarations, type, "JS");}
    for (const child of typeChildren(type)) {check(child);}
  };
  const types = [...program.types.map(({ body }) => body), ...program.caps.flatMap(({ operations }) => operations.map(({ type }) => type)), ...program.functions.flatMap((item) => functionTypes(item))];
  for (const type of types) {check(type);}
};

export { checkJavaScriptSums };
