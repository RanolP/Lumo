import type { CallExpr } from "#src/lipir/counts.ts";
import type { Stmt } from "#src/lipir/syntax.ts";
import { exprsIn } from "#src/lipir/names.ts";
import { givenOperation } from "#src/lipir/given.ts";
import { isCall } from "#src/lipir/counts.ts";

// The operands a call's callee only reads (lipir.typ 읽기만 하는 값).

// The parameters each function only reads, by position.
type Reads = Readonly<ReadonlyMap<string, ReadonlySet<number>>>;
// A parameter of a function: its name and the position.
type Parameter = readonly [string, number];

// The operands an operation of the platform's only reads.
const platformReads: Readonly<Record<string, readonly number[]>> = { "Layout.load": [0], "Layout.room": [0] };

const readBy = (call: CallExpr, reads: Reads): readonly number[] => {
  if (call.kind === "call") {return [...reads.get(call.callee) ?? []];}
  const performed = givenOperation(call);
  return performed?.cap.type.kind === "cap" ? platformReads[`${performed.cap.type.name}.${performed.operation}`] ?? [] : [];
};

/**
 * The parameters some call gives a reference for, though the function called only reads them.
 * @param {readonly Stmt[]} body A function's body.
 * @param {Reads} reads The parameters each function only reads.
 * @returns {readonly Parameter[]} The parameters.
 */
const givenAway = (body: readonly Stmt[], reads: Reads): readonly Parameter[] => exprsIn(body).flatMap((expr) => {
  if (expr.kind !== "call") {return [];}
  return readBy(expr, reads).filter((at) => expr.read?.includes(at) !== true).map((at) => [expr.callee, at] as const);
});

const calleesOf = (body: readonly Stmt[]): ReadonlySet<string> => new Set(exprsIn(body).flatMap((expr) => expr.kind === "call" ? [expr.callee] : []));
const callsOf = (stmt: Stmt): readonly CallExpr[] => exprsIn([stmt]).filter((expr) => isCall(expr));

export { calleesOf, callsOf, givenAway, readBy };
export type { Parameter, Reads };
