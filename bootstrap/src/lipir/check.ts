import type { Expr, LipirFunction, Program, Stmt } from "#src/lipir/syntax.ts";
import { exprChildren, patternBinds, stmtParts } from "#src/lipir/names.ts";

// The LIPIR checker (lipir.typ 검사): every variable is declared before it is read or assigned and in a block that
// Encloses the use, a break or continue names a loop around it, a fill writes a hole, and a call or closure names a
// Function of the program, a closure with the environment that function takes. A projection that fails it is an
// Internal compiler error.

type Names = Readonly<ReadonlySet<string>>;

interface Where { readonly functions: Readonly<ReadonlyMap<string, LipirFunction>>; readonly owner: string }

// What a block sees: its variables, the loops around it and the function it sits in.
interface Seen { readonly visible: Names; readonly labels: Names; readonly where: Where }

const fail = (where: Readonly<Where>, message: string): never => {
  throw new Error(`internal error: LIPIR ${where.owner}: ${message}`);
};

const checkClosure = (expr: Extract<Expr, { readonly kind: "closure" }>, where: Readonly<Where>): void => {
  const code = where.functions.get(expr.code);
  if (code === undefined) {fail(where, `closure of unknown function ${expr.code}`);}
  if ((code?.environment?.length ?? 0) !== (expr.environment?.length ?? 0)) {fail(where, `closure of ${expr.code} binds the wrong environment`);}
};

const checkExpr = (expr: Expr, visible: Names, where: Readonly<Where>): void => {
  if (expr.kind === "var" && !visible.has(expr.name)) {fail(where, `${expr.name} is not in scope`);}
  if (expr.kind === "call" && !where.functions.has(expr.callee)) {fail(where, `call to unknown function ${expr.callee}`);}
  if (expr.kind === "closure") {checkClosure(expr, where);}
  for (const child of exprChildren(expr)) {checkExpr(child, visible, where);}
};

// The checks a statement makes of itself, before its nested blocks.
const checkOwn = (stmt: Stmt, { visible, labels, where }: Readonly<Seen>): void => {
  for (const expr of stmtParts(stmt).exprs) {checkExpr(expr, visible, where);}
  if (stmt.kind === "assign" && !visible.has(stmt.name)) {fail(where, `assignment to undeclared ${stmt.name}`);}
  if ((stmt.kind === "break" || stmt.kind === "continue") && !labels.has(stmt.label)) {fail(where, `${stmt.kind} ${stmt.label} outside its loop`);}
  if (stmt.kind === "fill" && stmt.hole.kind !== "hole" && stmt.hole.kind !== "var") {fail(where, "fill writes no hole");}
};

// Each nested block of a statement, with what it sees beyond the statement's scope.
const nested = (stmt: Stmt, seen: Readonly<Seen>): readonly (readonly [readonly Stmt[], Seen])[] => {
  const { visible, labels } = seen;
  if (stmt.kind === "switch") {return stmt.cases.map(({ pattern, body }) => [body, { ...seen, visible: new Set([...visible, ...patternBinds(pattern)]) }] as const);}
  if (stmt.kind === "loop") {return [[stmt.body, { ...seen, labels: new Set([...labels, stmt.label]) }]];}
  if (stmt.kind === "catch") {return [[stmt.body, { ...seen, visible: new Set([...visible, stmt.boundary]) }], [stmt.handler, { ...seen, visible: new Set([...visible, stmt.caught]) }]];}
  return [];
};

// Checks a block in its own scope, so what it declares is gone after it.
const checkBlock = (stmts: readonly Stmt[], seen: Readonly<Seen>): void => {
  const visible = new Set(seen.visible);
  for (const stmt of stmts) {
    const current = { ...seen, visible };
    checkOwn(stmt, current);
    if (stmt.kind === "let") {visible.add(stmt.name);}
    for (const [block, inner] of nested(stmt, current)) {checkBlock(block, inner);}
  }
};

const indexed = (program: Readonly<Program>): ReadonlyMap<string, LipirFunction> => {
  const functions = new Map<string, LipirFunction>();
  for (const item of program.functions) {
    if (functions.has(item.name)) {fail({ functions, owner: item.name }, "declared twice");}
    functions.set(item.name, item);
  }
  return functions;
};

const checkFunction = (item: Readonly<LipirFunction>, where: Readonly<Where>): void => {
  const bound = [...item.environment ?? [], item.evidence, ...item.parameters];
  if (new Set(bound).size !== bound.length) {fail(where, "binds a name twice");}
  checkBlock(item.body, { visible: new Set(bound), labels: new Set(), where });
};

/**
 * Checks a LIPIR program.
 * @param {Program} program The program.
 * @returns {Program} The same program.
 */
export const check = (program: Readonly<Program>): Program => {
  const functions = indexed(program);
  for (const item of program.functions) {checkFunction(item, { functions, owner: item.name });}
  for (const [exported, name] of program.exports) {
    if (!functions.has(name)) {fail({ functions, owner: exported }, `exports unknown function ${name}`);}
  }
  return program;
};
