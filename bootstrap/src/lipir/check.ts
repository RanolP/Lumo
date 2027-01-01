import type { Expr, LipirFunction, Pattern, Program, Stmt, Type } from "#src/lipir/syntax.ts";
import { alternatives, fieldTypes, isSubtype } from "#src/lipir/subtype.ts";
import { declared, expand } from "#src/lipir/types.ts";
import { expectSubtype, typeOf } from "#src/lipir/typing.ts";
import { exprChildren, stmtParts } from "#src/lipir/names.ts";
import type { Cases } from "#src/syntax.ts";
import type { Typing } from "#src/lipir/typing.ts";
import { dispatch } from "#src/syntax.ts";
import { typeText } from "#src/lipir/type-text.ts";

// The LIPIR checker (lipir.typ 검사): every variable is declared before it is used and in a block that encloses the use,
// Every expression fits where it stands, a break or continue names a loop around it, a fill writes a hole of the value's
// Type, and an abort carries what its boundary expects. A projection that fails it is an internal compiler error.

type Variables = Readonly<ReadonlyMap<string, Type>>;

// What a block sees: its variables, the loops around it, the function it sits in, its result type, and whether it is the
// Body of a catch, whose frame a tail call would leave.
interface Seen { readonly variables: Variables; readonly labels: Readonly<ReadonlySet<string>>; readonly typing: Omit<Typing, "variables">; readonly result: Type; readonly guarded: boolean }

const typingOf = (seen: Readonly<Seen>): Typing => ({ ...seen.typing, variables: seen.variables });
const fits = (seen: Readonly<Seen>, expr: Expr, { right, what }: { readonly right: Type; readonly what: string }): void => {
  expectSubtype(typingOf(seen), { left: typeOf(expr, typingOf(seen)), right, what });
};
const declaredType = (seen: Readonly<Seen>, name: string): Type => seen.variables.get(name) ?? seen.typing.fail(`${name} is not in scope`);

// The variables a pattern binds when it matches a value of a type.
const patternVariables = (pattern: Pattern, type: Type, seen: Readonly<Seen>): readonly (readonly [string, Type])[] => {
  const { declarations, fail } = seen.typing;
  switch (pattern.kind) {
    case "bind": {
      if (!isSubtype(declarations, type, pattern.type)) {fail(`${pattern.name} binds ${typeText(type)} as ${typeText(pattern.type)}`);}
      return [[pattern.name, pattern.type]];
    }
    case "tag": { return alternatives(declarations, type).some((alternative) => isSubtype(declarations, { kind: "tag", value: pattern.value }, alternative)) ? [] : fail(`${typeText(type)} never is ${pattern.value}`);
    }
    case "int": { return alternatives(declarations, type).some((alternative) => alternative.kind === "int" && alternative.name === pattern.type) ? [] : fail(`case ${pattern.value} tests ${typeText(type)}`);
    }
    case "record": {
      const parts = fieldTypes(declarations, type, pattern.items.map((item) => item.kind === "tag" ? item.value : undefined)) ?? fail(`no alternative of ${typeText(type)} matches a record of ${pattern.items.length}`);
      return pattern.items.flatMap((item, index) => patternVariables(item, parts[index], seen));
    }
    default: { return pattern satisfies never;
    }
  }
};

const withVariables = (seen: Readonly<Seen>, added: readonly (readonly [string, Type])[]): Seen => ({ ...seen, variables: new Map([...seen.variables, ...added]) });

type Nested = readonly (readonly [readonly Stmt[], Seen])[];
const none: Nested = [];

const fillRule = (stmt: Extract<Stmt, { readonly kind: "fill" }>, seen: Readonly<Seen>): Nested => {
  const hole = typeOf(stmt.hole, typingOf(seen));
  if (hole.kind !== "hole") {return seen.typing.fail(`fill writes ${typeText(hole)}, which is no hole`);}
  fits(seen, stmt.value, { right: hole.value, what: "the filled value" });
  return none;
};

const abortRule = (stmt: Extract<Stmt, { readonly kind: "abort" }>, seen: Readonly<Seen>): Nested => {
  const boundary = typeOf(stmt.boundary, typingOf(seen));
  if (boundary.kind !== "boundary") {return seen.typing.fail(`abort leaves ${typeText(boundary)}, which is no boundary`);}
  fits(seen, stmt.value, { right: boundary.value, what: "the aborted value" });
  return none;
};

const jumpRule = (stmt: Extract<Stmt, { readonly kind: "break" | "continue" }>, seen: Readonly<Seen>): Nested => seen.labels.has(stmt.label) ? none : seen.typing.fail(`${stmt.kind} ${stmt.label} outside its loop`);

const typed = (stmt: { readonly value: Expr }, seen: Readonly<Seen>): Nested => {
  typeOf(stmt.value, typingOf(seen));
  return none;
};

// A frame cell is made only inside a catch body, whose with's frame holds it (lipir.typ 프레임 셀).
const framed = (expr: Expr): boolean => ((expr.kind === "new" || expr.kind === "closure" || expr.kind === "keyed") && expr.local === true) || exprChildren(expr).some((child) => framed(child));
const frameRule = (stmt: Stmt, seen: Readonly<Seen>): void => {
  if (!seen.guarded && stmtParts(stmt).exprs.some((expr) => framed(expr))) {seen.typing.fail("a frame cell outside a catch body");}
};

// The checks a statement makes of itself, and the blocks nested in it with what each sees.
const rules: Cases<Stmt, (seen: Readonly<Seen>) => Nested> = {
  let: (stmt) => (seen) => {
    if (stmt.value !== undefined) {fits(seen, stmt.value, { right: stmt.type, what: `${stmt.name}'s value` });}
    return none;
  },
  assign: (stmt) => (seen) => {
    fits(seen, stmt.value, { right: declaredType(seen, stmt.name), what: `the value assigned to ${stmt.name}` });
    return none;
  },
  expr: (stmt) => (seen) => typed(stmt, seen),
  dropReuse: (stmt) => (seen) => {
    const given = typeOf(stmt.value, typingOf(seen));
    if (expand(seen.typing.declarations, given).kind !== "cell") {seen.typing.fail(`drop_reuse gives up ${typeText(given)}, which is no cell`);}
    return none;
  },
  unrollReuse: (stmt) => (seen) => {
    fits(seen, { kind: "unroll", cell: stmt.cell }, { right: stmt.type, what: `${stmt.name}'s value` });
    return none;
  },
  dup: (stmt) => (seen) => typed(stmt, seen),
  parts: (stmt) => (seen) => typed(stmt, seen),
  drop: (stmt) => (seen) => typed(stmt, seen),
  return: (stmt) => (seen) => {
    fits(seen, stmt.value, { right: seen.result, what: "the returned value" });
    return none;
  },
  tailcall: (stmt) => (seen) => {
    if (seen.guarded) {seen.typing.fail("a tail call inside a catch body");}
    fits(seen, stmt.value, { right: seen.result, what: "the tail call's result" });
    return none;
  },
  fill: (stmt) => (seen) => fillRule(stmt, seen),
  abort: (stmt) => (seen) => abortRule(stmt, seen),
  break: (stmt) => (seen) => jumpRule(stmt, seen),
  continue: (stmt) => (seen) => jumpRule(stmt, seen),
  switch: (stmt) => (seen) => {
    const subject = typeOf(stmt.value, typingOf(seen));
    return stmt.cases.map(({ pattern, body }) => [body, withVariables(seen, patternVariables(pattern, subject, seen))] as const);
  },
  loop: (stmt) => (seen) => [[stmt.body, { ...seen, labels: new Set([...seen.labels, stmt.label]) }]],
  catch: (stmt) => (seen) => (stmt.owed ?? []).some((name) => !seen.variables.has(name)) ? seen.typing.fail(`catch ${stmt.boundary} owes a variable not in scope`) : [[stmt.body, { ...withVariables(seen, [[stmt.boundary, { kind: "boundary", value: stmt.type }]]), guarded: true }], [stmt.handler, withVariables(seen, [[stmt.caught, stmt.type]])]],
};

// The variables a statement declares for the statements after it; a token takes the type of the cell it came from.
const declares = (stmt: Stmt, seen: Readonly<Seen>): readonly (readonly [string, Type])[] => {
  const token = (cell: Expr): Type => ({ kind: "token", cell: typeOf(cell, typingOf(seen)) });
  if (stmt.kind === "let") {return [[stmt.name, stmt.type]];}
  if (stmt.kind === "parts") {return patternVariables(stmt.pattern, typeOf(stmt.value, typingOf(seen)), seen);}
  if (stmt.kind === "dropReuse") {return [[stmt.token, token(stmt.value)]];}
  return stmt.kind === "unrollReuse" ? [[stmt.name, stmt.type], [stmt.token, token(stmt.cell)]] : [];
};

// Checks a block in its own scope, so what it declares is gone after it.
const checkBlock = (stmts: readonly Stmt[], seen: Readonly<Seen>): void => {
  let current = seen;
  for (const stmt of stmts) {
    frameRule(stmt, current);
    for (const [block, inner] of dispatch(stmt, rules)(current)) {checkBlock(block, inner);}
    current = withVariables(current, declares(stmt, current));
  }
};

const indexed = (program: Readonly<Program>): ReadonlyMap<string, LipirFunction> => {
  const functions = new Map<string, LipirFunction>();
  for (const item of program.functions) {
    if (functions.has(item.name)) {throw new Error(`internal error: LIPIR ${item.name} is declared twice`);}
    functions.set(item.name, item);
  }
  return functions;
};

const checkFunction = (item: Readonly<LipirFunction>, typing: Omit<Typing, "variables" | "fail">): void => {
  const fail = (message: string): never => {throw new Error(`internal error: LIPIR ${item.name}: ${message}`);};
  const bound = [...item.environment ?? [], item.evidence, ...item.parameters];
  if (new Set(bound.map(({ name }) => name)).size !== bound.length) {fail("binds a name twice");}
  checkBlock(item.body, { variables: new Map(bound.map(({ name, type }) => [name, type])), labels: new Set(), typing: { ...typing, fail }, result: item.result, guarded: false });
};

/**
 * Checks a LIPIR program.
 * @param {Program} program The program.
 * @returns {Program} The same program.
 */
export const check = (program: Readonly<Program>): Program => {
  const functions = indexed(program);
  const typing = { declarations: declared(program), functions };
  for (const item of program.functions) {checkFunction(item, typing);}
  for (const [exported, name] of program.exports) {
    if (!functions.has(name)) {throw new Error(`internal error: LIPIR exports ${exported} as unknown function ${name}`);}
  }
  return program;
};
