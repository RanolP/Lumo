import type { CapDeclaration, Stmt, Type } from "#src/lipir/syntax.ts";
import type { CallExpr } from "#src/lipir/counts.ts";
import { exprsIn } from "#src/lipir/names.ts";
import { givenOperation } from "#src/lipir/given.ts";
import { isCall } from "#src/lipir/counts.ts";
import { targetTypeOf } from "#src/types/target-types.ts";

// The operands a call's callee only reads (lipir.typ 읽기만 하는 값).

// The parameters each function only reads, by position, and each operation of a cap whose target gives it types, by
// `cap.operation`.
type Reads = Readonly<ReadonlyMap<string, ReadonlySet<number>>>;
// A parameter of a function: its name and the position.
type Parameter = readonly [string, number];

const ownType = (cap: string, type: Type): boolean => type.kind === "named" ? targetTypeOf(type.name)?.capability === cap : type.kind === "record" && type.items.some((item) => ownType(cap, item));
/**
 * The operands a cap's operations only read: a value of its own associated type, by an operation that gives none back.
 * @param {CapDeclaration} cap The cap.
 * @returns {readonly (readonly [string, ReadonlySet<number>])[]} The operands' positions, by `cap.operation`.
 */
const operationReads = ({ name, operations }: Readonly<CapDeclaration>): readonly (readonly [string, ReadonlySet<number>])[] => operations.flatMap(({ key, type }) => {
  const body = type.kind === "forall" ? type.body : type;
  const taken = body.kind === "fn" && !ownType(name, body.result) ? body.parameters.flatMap((parameter, at) => ownType(name, parameter) ? [at] : []) : [];
  return taken.length === 0 ? [] : [[`${name}.${key}`, new Set(taken)] as const];
});

const readBy = (call: CallExpr, reads: Reads): readonly number[] => {
  if (call.kind === "call") {return [...reads.get(call.callee) ?? []];}
  const performed = givenOperation(call);
  return performed?.cap.type.kind === "cap" ? [...reads.get(`${performed.cap.type.name}.${performed.operation}`) ?? []] : [];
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

export { calleesOf, callsOf, givenAway, operationReads, readBy };
export type { Parameter, Reads };
