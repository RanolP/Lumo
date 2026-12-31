import type { Expr, LipirFunction, Program, Stmt } from "#src/lipir/syntax.ts";
import { exprChildren, stmtParts } from "#src/lipir/names.ts";
import { exprWith, keepName, keepType, stmtWith } from "#src/lipir/rewrite.ts";
import type { BlockRewrite } from "#src/lipir/rewrite.ts";
import { givenOperation } from "#src/lipir/given.ts";

// Which calls of a linked program may abort (lipir.typ 정적 연결). A type says that a call may abort when some cap it is
// Handed could. A linked call names the function it runs, so it may abort only where that function's body does or makes a
// Call that may, and an operation of the platform's only where a cap it is given may. A call that cannot is not checked,
// And a catch nothing aborts to is its body.

type Call = Extract<Expr, { readonly kind: "call" | "callRef" }>;

// The functions a call may run, or undefined where one is unknown.
type Reached = readonly string[] | undefined;

const isCall = (expr: Expr): expr is Call => expr.kind === "call" || expr.kind === "callRef";
const all = (parts: readonly Reached[]): Reached => parts.every((part) => part !== undefined) ? parts.flat() : undefined;

// What a cap or a record of caps may run. A clause that binds something may bind the boundary it aborts to.
const through = (evidence: Expr): Reached => {
  if (evidence.kind === "given") {return [];}
  if (evidence.kind === "closure") {return (evidence.environment ?? []).length === 0 ? [evidence.code] : undefined;}
  return evidence.kind === "keyed" ? all(evidence.entries.map(({ value }) => through(value))) : undefined;
};
const reached = (call: Call): Reached => {
  if (call.kind === "call") {return [call.callee];}
  return givenOperation(call) === undefined ? undefined : through(call.evidence);
};

const nested = (expr: Expr): readonly Expr[] => [expr, ...exprChildren(expr).flatMap((child) => nested(child))];
const exprsOf = (body: readonly Stmt[]): readonly Expr[] => body.flatMap((stmt) => {
  const { exprs, blocks } = stmtParts(stmt);
  return [...exprs.flatMap((expr) => nested(expr)), ...blocks.flatMap((block) => exprsOf(block))];
});
const abortsItself = (body: readonly Stmt[]): boolean => body.some((stmt) => stmt.kind === "abort" || stmtParts(stmt).blocks.some((block) => abortsItself(block)));

// The functions whose body may abort: the ones that do, or that make a call that may.
const abortingFunctions = (functions: readonly LipirFunction[]): ReadonlySet<string> => {
  const calls = new Map(functions.map(({ name, body }) => [name, exprsOf(body).flatMap((expr) => isCall(expr) && expr.aborts ? [reached(expr)] : [])] as const));
  const aborting = new Set(functions.flatMap(({ name, body }) => abortsItself(body) || calls.get(name)?.includes(undefined) === true ? [name] : []));
  for (let count = -1; count < aborting.size;) {
    count = aborting.size;
    for (const [name, made] of calls) {if (made.some((names) => names?.some((callee) => aborting.has(callee)) === true)) {aborting.add(name);}}
  }
  return aborting;
};

// Whether an expression makes a cell in the frame of the catch around it.
const framed = (expr: Expr): boolean => (expr.kind === "new" || expr.kind === "closure" || expr.kind === "keyed") && expr.local === true;

// Whether a catch is needed: its body aborts, makes a call that may, names the boundary or makes a cell in its frame.
const needed = (body: readonly Stmt[], boundary: string): boolean => abortsItself(body) || exprsOf(body).some((expr) => isCall(expr) && expr.aborts || framed(expr) || expr.kind === "var" && expr.name === boundary);

const settled = (body: readonly Stmt[], may: (call: Call) => boolean): readonly Stmt[] => {
  const to: BlockRewrite = {
    name: keepName, type: keepType,
    expr: (expr): Expr => {
      const made = exprWith(expr, to);
      if (!isCall(made) || !made.aborts || may(made)) {return made;}
      const { owed: _owed, ...call } = made;
      return { ...call, aborts: false };
    },
    block: (stmts): readonly Stmt[] => stmts.flatMap((stmt) => {
      const made = stmtWith(stmt, to);
      return made.kind === "catch" && !needed(made.body, made.boundary) ? made.body : [made];
    }),
  };
  return to.block(body);
};

/**
 * Marks as aborting only the functions and calls of a linked program that may abort. A function used as a value or
 * called by a host keeps the type it is called at.
 * @param {Program} program The linked program.
 * @returns {Program} The program.
 */
export const settleAborts = (program: Readonly<Program>): Program => {
  const aborting = abortingFunctions(program.functions);
  const typed = new Set([...program.exports.values(), ...program.functions.flatMap(({ body }) => exprsOf(body)).flatMap((expr) => expr.kind === "closure" ? [expr.code] : [])]);
  const may = (call: Call): boolean => reached(call)?.some((name) => aborting.has(name)) ?? true;
  return { ...program, functions: program.functions.map((item) => ({ ...item, aborts: item.aborts && (typed.has(item.name) || aborting.has(item.name)), body: settled(item.body, may) })) };
};
