import type { AppliedId, Language, NodeVisitor, RecExpr, Slot } from "#src/egraph/egraph.ts";
import type { Pattern, Substitution } from "#src/egraph/pattern.ts";
import type { Rewrite, RewriteApplier } from "#src/egraph/rewrite.ts";
import { instantiate, patternNode, patternVariable } from "#src/egraph/pattern.ts";
import { CheckedGraph } from "./egraph-invariants.ts";
import type { PatternMatch } from "#src/egraph/ematch.ts";
import { SlotMap } from "#src/egraph/egraph.ts";
import assert from "node:assert/strict";
import { ematch } from "#src/egraph/ematch.ts";
import { run } from "#src/egraph/runner.ts";
import { test } from "node:test";

type BinaryKind = "add" | "app";
type Node =
  | { readonly kind: "num"; readonly value: number }
  | { readonly kind: "var"; readonly slot: Slot }
  | { readonly kind: "lam"; readonly slot: Slot; readonly body: AppliedId }
  | { readonly kind: "let"; readonly slot: Slot; readonly value: AppliedId; readonly body: AppliedId }
  | { readonly kind: BinaryKind; readonly left: AppliedId; readonly right: AppliedId };

const visitNode = (node: Node, visit: NodeVisitor): Node => {
  switch (node.kind) {
    case "num": { return node; }
    case "var": { return { ...node, slot: visit.slot(node.slot) }; }
    case "lam": { return visit.bind(node.slot, (slot) => ({ ...node, slot, body: visit.child(node.body) })); }
    case "let": {
      const value = visit.child(node.value);
      return visit.bind(node.slot, (slot) => ({ ...node, slot, value, body: visit.child(node.body) }));
    }
    case "add":
    case "app": { return { ...node, left: visit.child(node.left), right: visit.child(node.right) }; }
    default: { const exhaustive: never = node; return exhaustive; }
  }
};

const language: Language<Node> = {
  kind: (node) => node.kind,
  dataKey: (node) => node.kind === "num" ? String(node.value) : "",
  visit: visitNode,
};

const variable = (slot: Slot): Node => ({ kind: "var", slot });
const num = (value: number): Node => ({ kind: "num", value });
const lambda = (slot: Slot, body: AppliedId): Node => ({ kind: "lam", slot, body });
const letIn = (slot: Slot, value: AppliedId, body: AppliedId): Node => ({ kind: "let", slot, value, body });
const binary = (kind: BinaryKind, left: AppliedId, right: AppliedId): Node => ({ kind, left, right });
const newGraph = (): CheckedGraph<Node> => new CheckedGraph(language);
const two = 2;

const alphaKey = ({ node, children }: RecExpr<Node>, bound: Readonly<ReadonlyMap<Slot, string>> = new Map()): string => {
  switch (node.kind) {
    case "num": { return String(node.value); }
    case "var": { return bound.get(node.slot) ?? String(node.slot); }
    case "lam": {
      const inner = new Map([...bound, [node.slot, `#${bound.size}`]]);
      return `(λ ${alphaKey(children[0], inner)})`;
    }
    case "let": {
      const inner = new Map([...bound, [node.slot, `#${bound.size}`]]);
      return `(let ${alphaKey(children[0], bound)} ${alphaKey(children[1], inner)})`;
    }
    case "add":
    case "app": { return `(${node.kind} ${alphaKey(children[0], bound)} ${alphaKey(children[1], bound)})`; }
    default: { const exhaustive: never = node; return exhaustive; }
  }
};

const hole: AppliedId = { id: 0, slots: SlotMap.of() };
const patLam = (slot: Slot, body: Pattern<Node>): Pattern<Node> => patternNode(lambda(slot, hole), body);
const patLet = (slot: Slot, value: Pattern<Node>, body: Pattern<Node>): Pattern<Node> => (
  patternNode(letIn(slot, hole, hole), value, body)
);
const patBinary = (kind: BinaryKind, left: Pattern<Node>, right: Pattern<Node>): Pattern<Node> => (
  patternNode(binary(kind, hole, hole), left, right)
);
const leftPat = patternVariable("a");
const bodyPat = patternVariable("b");
const argPat = patternVariable("t");
const uses = (substitution: Substitution, name: string, slot: Slot): boolean => (
  substitution.get(name)?.slots.values().has(slot) ?? false
);
const when = (condition: (substitution: Substitution) => boolean, rhs: Pattern<Node>): RewriteApplier<Node> => (
  (graph, { substitution }) => condition(substitution) ? instantiate(graph, rhs, substitution) : undefined
);

const letBinary = (kind: BinaryKind): Rewrite<Node> => {
  const body = patBinary(kind, leftPat, bodyPat);
  const result = patBinary(kind, patLet("x", argPat, leftPat), patLet("x", argPat, bodyPat));
  return {
    name: `let-${kind}`,
    searcher: patLet("x", argPat, body),
    applier: when((substitution) => uses(substitution, "a", "x") || uses(substitution, "b", "x"), result),
  };
};

// The Rust let_small_step.rs visits the body first. This language visits the initializer first.
const letUnused: Rewrite<Node> = {
  name: "let-unused",
  searcher: patLet("x", argPat, bodyPat),
  applier: when((substitution) => !uses(substitution, "b", "x"), bodyPat),
};
const beta: Rewrite<Node> = { name: "beta", searcher: patBinary("app", patLam("x", bodyPat), argPat), applier: patLet("x", argPat, bodyPat) };
const letSmallStep: readonly Rewrite<Node>[] = [
  beta,
  letUnused,
  { name: "let-var", searcher: patLet("x", argPat, patternNode(variable("x"))), applier: argPat },
  letBinary("app"),
  letBinary("add"),
  {
    name: "let-lam",
    searcher: patLet("x", argPat, patLam("y", bodyPat)),
    applier: when((substitution) => uses(substitution, "b", "x"), patLam("y", patLet("x", argPat, bodyPat))),
  },
];

// SlotMap keeps its entries in a private field, which deepEqual skips; compare plain forms instead.
const plain = ({ id, slots }: Readonly<AppliedId>): unknown => ({ id, slots: [...slots.entries()] });
const plainMatch = ({ root, substitution }: Readonly<PatternMatch>): unknown => ({
  root: plain(root),
  substitution: [...substitution].map(([name, value]: readonly [string, Readonly<AppliedId>]): unknown => [name, plain(value)]),
});
const assertMatches = (actual: readonly PatternMatch[], expected: readonly PatternMatch[]): void => {
  assert.deepEqual(actual.map((match) => plainMatch(match)), expected.map((match) => plainMatch(match)));
};

await test("matches add children in language visit order", () => {
  const graph = newGraph();
  const left = graph.add(num(1));
  const right = graph.add(num(two));
  const sum = graph.add(binary("add", left, right));
  assertMatches(ematch(graph, patBinary("add", leftPat, bodyPat)), [{ root: sum, substitution: new Map([["a", left], ["b", right]]) }]);
});

await test("matches lambda bodies with their bound pattern slot", () => {
  const graph = newGraph();
  const value = graph.add(variable("name"));
  const root = graph.add(lambda("name", value));
  const expected = graph.add(variable("x"));
  assertMatches(ematch(graph, patLam("x", bodyPat)), [{ root, substitution: new Map([["b", expected]]) }]);
});

await test("a let binder is visible in its body and fresh from its initializer's free slot", () => {
  const graph = newGraph();
  const value = graph.add(variable("x"));
  graph.add(letIn("x", value, value));
  const [match] = ematch(graph, patLet("x", argPat, bodyPat));
  assert.deepEqual(plain(match.substitution.get("b") ?? assert.fail("b is unbound")), plain(value));
  assert.deepEqual(match.substitution.get("t")?.slots.values(), match.root.slots.values());
  assert.equal(uses(match.substitution, "t", "x"), false);
});

await test("a repeated variable cannot unify a lambda-bound slot with an outside slot", () => {
  const graph = newGraph();
  const value = graph.add(variable("x"));
  const bound = graph.add(lambda("x", value));
  graph.add(binary("app", bound, value));
  const literal = graph.add(num(0));
  const constant = graph.add(lambda("x", literal));
  const root = graph.add(binary("app", constant, literal));
  const pattern = patBinary("app", patLam("x", bodyPat), bodyPat);
  assertMatches(ematch(graph, pattern), [{ root, substitution: new Map([["b", literal]]) }]);
});

await test("e-matching explores other e-nodes and honors literal payloads", () => {
  const graph = newGraph();
  const left = graph.add(num(1));
  const right = graph.add(num(two));
  const root = graph.add(binary("app", left, left));
  graph.union(root, graph.add(binary("app", right, left)));
  graph.rebuild();
  const pattern = patBinary("app", patternNode(num(two)), bodyPat);
  assertMatches(ematch(graph, pattern), [{ root: graph.resolve(root), substitution: new Map([["b", left]]) }]);
});

await test("let small-step rules saturate beta reduction through add", () => {
  const graph = newGraph();
  const vx = graph.add(variable("x"));
  const sum = graph.add(binary("add", vx, vx));
  const fn = graph.add(lambda("x", sum));
  const arg = graph.add(num(two));
  const root = graph.add(binary("app", fn, arg));
  assert.equal(run(graph, letSmallStep).stopReason, "saturated");
  assert.equal(alphaKey(graph.extract(root)), "(add 2 2)");
});

await test("let small-step rules keep an argument free under a same-named lambda", () => {
  const graph = newGraph();
  const vx = graph.add(variable("x"));
  const vy = graph.add(variable("y"));
  const sum = graph.add(binary("add", vx, vy));
  const inner = graph.add(lambda("y", sum));
  const outer = graph.add(lambda("x", inner));
  const root = graph.add(binary("app", outer, vy));
  assert.equal(run(graph, letSmallStep).stopReason, "saturated");
  assert.equal(alphaKey(graph.extract(root)), "(λ (add y #0))");
});

await test("the conditional let applier only drops a let with an unused binder", () => {
  const graph = newGraph();
  const vx = graph.add(variable("x"));
  const value = graph.add(num(two));
  const used = graph.add(letIn("x", value, vx));
  const unused = graph.add(letIn("other", value, vx));
  const report = run(graph, [letUnused]);
  assert.equal(graph.equivalent(unused, vx), true);
  assert.equal(graph.equivalent(used, vx), false);
  assert.equal(report.stopReason, "saturated");
});

await test("the iteration limit stops before searching newly created nodes", () => {
  const graph = newGraph();
  const vx = graph.add(variable("x"));
  const fn = graph.add(lambda("x", vx));
  const arg = graph.add(num(two));
  const root = graph.add(binary("app", fn, arg));
  const report = run(graph, letSmallStep, { iterationLimit: 1 });
  assert.deepEqual([report.stopReason, report.iterations, graph.equivalent(root, arg)], ["iteration-limit", 1, false]);
});

await test("the node limit stops after a growing batch", () => {
  const graph = newGraph();
  const vx = graph.add(variable("x"));
  const fn = graph.add(lambda("x", vx));
  const arg = graph.add(num(two));
  const root = graph.add(binary("app", fn, arg));
  const nodeLimit = graph.nodeCount;
  const report = run(graph, [beta], { nodeLimit });
  assert.deepEqual([report.stopReason, report.iterations, report.nodeCount], ["node-limit", 1, nodeLimit + 1]);
  assert.equal(graph.equivalent(root, arg), false);
});

await test("a run closes congruence for the equalities of its last batch", () => {
  const graph = newGraph();
  const one = graph.add(num(1));
  const twoId = graph.add(num(two));
  const vx = graph.add(variable("x"));
  const left = graph.add(binary("add", one, vx));
  const right = graph.add(binary("add", twoId, vx));
  const report = run(graph, [{ name: "one-to-two", searcher: patternNode(num(1)), applier: (): AppliedId => twoId }]);
  assert.deepEqual([report.stopReason, graph.equivalent(left, right)], ["saturated", true]);
});
