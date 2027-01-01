import type { Expr, LipirFunction, Stmt, Type } from "#src/lipir/syntax.ts";
import { exprWith, keepName, keepType, stmtWith } from "#src/lipir/rewrite.ts";
import type { BlockRewrite } from "#src/lipir/rewrite.ts";
import { closed } from "#src/lipir/closed.ts";

// The functions that recurse polymorphically (lipir.typ 정적 연결), for which static linking makes no copy: a call inside a
// Recursive group hands a member a type built around one of its own type parameters, as `f[T]` calling `f[(T, T)]` does, so
// Its copies would have no end. A group whose calls hand only type parameters themselves and closed types has copies only
// For combinations of the program's own types, finitely many.

// A call or a closure of a function, with the type arguments it hands over.
interface Edge { readonly callee: string; readonly types: readonly Type[] }

const edgesOf = (item: Readonly<LipirFunction>): readonly Edge[] => {
  const found: Edge[] = [];
  const to: BlockRewrite = {
    name: keepName, type: keepType,
    expr: (expr): Expr => {
      if (expr.kind === "call") { found.push({ callee: expr.callee, types: expr.typeArguments }); }
      if (expr.kind === "closure") { found.push({ callee: expr.code, types: expr.typeArguments ?? [] }); }
      return exprWith(expr, to);
    },
    block: (stmts): readonly Stmt[] => stmts.map((stmt) => stmtWith(stmt, to)),
  };
  to.block(item.body);
  return found;
};

// A type argument that grows: it is built around a type variable rather than being one.
const grows = (type: Type): boolean => type.kind !== "var" && !closed(type);

type Neighbours = (name: string) => readonly string[];

const reach = (from: string, neighbours: Neighbours): ReadonlySet<string> => {
  const seen = new Set<string>();
  const pending = [from];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (!seen.has(name)) {
      seen.add(name);
      pending.push(...neighbours(name));
    }
  }
  return seen;
};

// The calls of a program both ways.
interface Graph { readonly edges: Readonly<ReadonlyMap<string, readonly Edge[]>>; readonly forward: Neighbours; readonly backward: Neighbours }
const graphOf = (functions: readonly Readonly<LipirFunction>[]): Graph => {
  const edges = new Map(functions.map((item) => [item.name, edgesOf(item)]));
  const callers = new Map<string, readonly string[]>();
  for (const [caller, out] of edges) { for (const { callee } of out) { callers.set(callee, [...callers.get(callee) ?? [], caller]); } }
  return { edges, forward: (name) => (edges.get(name) ?? []).map(({ callee }) => callee), backward: (name) => callers.get(name) ?? [] };
};

// The group a call is in when its callee reaches its caller back: what the callee reaches and what reaches the caller.
const groupOf = (graph: Readonly<Graph>, caller: string, callee: string): readonly string[] => {
  const after = reach(callee, graph.forward);
  return after.has(caller) ? [...reach(caller, graph.backward)].filter((name) => after.has(name)) : [];
};

/**
 * The functions of a program that are in a recursive group with a call whose type arguments grow.
 * @param {readonly LipirFunction[]} functions The program's functions.
 * @returns {ReadonlySet<string>} Their names.
 */
const polymorphicallyRecursive = (functions: readonly Readonly<LipirFunction>[]): ReadonlySet<string> => {
  const graph = graphOf(functions);
  return new Set([...graph.edges].flatMap(([caller, out]: readonly [string, readonly Edge[]]) => out.filter(({ types }) => types.some((type) => grows(type))).flatMap(({ callee }) => groupOf(graph, caller, callee))));
};

export { polymorphicallyRecursive };
