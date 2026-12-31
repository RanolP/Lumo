import type { Expr } from "#src/lipir/syntax.ts";

// The caps the linked program fixes, as expressions (lipir.typ 정적 연결).

type Given = Extract<Expr, { readonly kind: "given" }>;

const isGiven = (expr: Expr | undefined): expr is Given => expr?.kind === "given";

/**
 * The operation of the platform's a call performs, when the program fixes which it is.
 * @param {Expr} expr The call.
 * @returns {{ cap: Given, operation: string } | undefined} The platform's cap and the operation's key.
 */
const givenOperation = (expr: Expr): { readonly cap: Given; readonly operation: string } | undefined => expr.kind === "callRef" && expr.callee.kind === "slot" && isGiven(expr.callee.record) ? { cap: expr.callee.record, operation: expr.callee.key } : undefined;

export { givenOperation, isGiven };
export type { Given };
