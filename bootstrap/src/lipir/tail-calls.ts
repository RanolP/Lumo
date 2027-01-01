import type { LipirFunction, Stmt } from "#src/lipir/syntax.ts";
import { exprsIn, stmtParts } from "#src/lipir/names.ts";

// The tail calls of a program's functions, and which of them stand in a loop of tail calls (lipir.typ 꼬리 호출).

type TailCall = Extract<Stmt, { readonly kind: "tailcall" }>["value"];
type Edges = Readonly<ReadonlyMap<string, readonly string[]>>;

const tailCalls = (stmts: readonly Stmt[]): readonly TailCall[] => stmts.flatMap((stmt) => [...stmt.kind === "tailcall" ? [stmt.value] : [], ...stmtParts(stmt).blocks.flatMap((block) => tailCalls(block))]);

// The nodes a node reaches along the edges.
const reachable = (edges: Edges, from: string): ReadonlySet<string> => {
  const seen = new Set<string>();
  const pending = [...edges.get(from) ?? []];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (!seen.has(next)) {
      seen.add(next);
      pending.push(...edges.get(next) ?? []);
    }
  }
  return seen;
};

/**
 * Which tail calls may run again before they return, by way of more tail calls. Only those need the caller's frame to be
 * gone: any other adds at most one frame each. A tail call of a function value may run every function used as one.
 * @param {readonly LipirFunction[]} functions The program's functions.
 * @returns {(caller: string, callee: string) => boolean} Whether a tail call of the callee may come back to the caller.
 */
const tailLoops = (functions: readonly LipirFunction[]): (caller: string, callee: string) => boolean => {
  const values = functions.flatMap(({ body }) => exprsIn(body)).flatMap((expr) => expr.kind === "closure" ? [expr.code] : []);
  // No function has the empty name, which stands for every function value.
  const edges = new Map([["", values], ...functions.map(({ name, body }) => [name, tailCalls(body).map((call) => call.kind === "call" ? call.callee : "")] as const)]);
  const reached = new Map<string, ReadonlySet<string>>();
  return (caller, callee) => {
    const from = reached.get(callee) ?? reachable(edges, callee);
    reached.set(callee, from);
    return caller === callee || from.has(caller);
  };
};

export { reachable, tailCalls, tailLoops };
export type { Edges };
