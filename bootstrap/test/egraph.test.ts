import type { AppliedId, CostFunction, Language, NodeVisitor, RecExpr, Slot } from "#src/egraph/egraph.ts";
import { SlotMap, freshSlot } from "#src/egraph/egraph.ts";
import { CheckedGraph } from "./egraph-invariants.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

type BinaryKind = "add" | "app" | "mul";
type Node =
  | { readonly kind: "num"; readonly value: number }
  | { readonly kind: "var"; readonly slot: Slot }
  | { readonly kind: "lam"; readonly slot: Slot; readonly body: AppliedId }
  | { readonly kind: "let"; readonly slot: Slot; readonly value: AppliedId; readonly body: AppliedId }
  | { readonly kind: BinaryKind; readonly left: AppliedId; readonly right: AppliedId };

const mapNode = (node: Node, visit: NodeVisitor): Node => {
  switch (node.kind) {
    case "num": { return node; }
    case "var": { return { ...node, slot: visit.slot(node.slot) }; }
    case "lam": { return visit.bind(node.slot, (slot) => ({ ...node, slot, body: visit.child(node.body) })); }
    case "let": {
      const value = visit.child(node.value);
      return visit.bind(node.slot, (slot) => ({ ...node, slot, value, body: visit.child(node.body) }));
    }
    case "add":
    case "app":
    case "mul": { return { ...node, left: visit.child(node.left), right: visit.child(node.right) }; }
    default: { const exhaustive: never = node; return exhaustive; }
  }
};

const language: Language<Node> = {
  kind: (node) => node.kind,
  dataKey: (node) => node.kind === "num" ? String(node.value) : "",
  visit: mapNode,
};

const variable = (slot: Slot): Node => ({ kind: "var", slot });
const number = (value: number): Node => ({ kind: "num", value });
const lambda = (slot: Slot, body: AppliedId): Node => ({ kind: "lam", slot, body });
const letIn = (slot: Slot, value: AppliedId, body: AppliedId): Node => ({ kind: "let", slot, value, body });
const binary = (kind: BinaryKind, left: AppliedId, right: AppliedId): Node => ({ kind, left, right });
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
    case "app":
    case "mul": { return `(${node.kind} ${alphaKey(children[0], bound)} ${alphaKey(children[1], bound)})`; }
    default: { const exhaustive: never = node; return exhaustive; }
  }
};

const newGraph = (): CheckedGraph<Node> => new CheckedGraph(language);

const unionAndRebuild = (graph: Readonly<CheckedGraph<Node>>, left: AppliedId, right: AppliedId): void => {
  graph.union(left, right);
  graph.rebuild();
};
const sumOfValues: CostFunction<Node> = (node, costs) => node.kind === "num" ? node.value + 1 : 1 + costs.reduce((total, cost) => total + cost, 0);

await test("slot map inversion preserves bijections", () => {
  const fresh = freshSlot();
  const left = new SlotMap([["x", "u"], ["y", fresh]]);
  const inverse = left.inverse();
  const right = new SlotMap([[fresh, "s"], ["u", "t"]]);
  const composed = left.compose(right);
  assert.ok(left.compose(inverse).equals(SlotMap.identity(["x", "y"])));
  assert.ok(inverse.compose(left).equals(SlotMap.identity([fresh, "u"])));
  assert.ok(composed.inverse().equals(right.inverse().compose(inverse)));
  assert.ok(inverse.inverse().equals(left));
});

await test("slot map composition is associative", () => {
  const left = new SlotMap([["x", "u"], ["y", "v"]]);
  const right = new SlotMap([["u", "s"], ["v", "t"]]);
  const final = new SlotMap([["s", "y"], ["t", "x"]]);
  const tail = right.compose(final);
  assert.ok(left.compose(right).compose(final).equals(left.compose(tail)));
});

await test("partial composition drops missing slots and accepts an empty map", () => {
  const left = new SlotMap([["x", "u"], ["y", "v"]]);
  const right = new SlotMap([["v", "z"]]);
  const empty = new SlotMap();
  assert.ok(left.composePartial(right).equals(new SlotMap([["y", "z"]])));
  assert.ok(empty.compose(empty).equals(empty));
});

await test("slot maps reject duplicate slots and incompatible total composition", () => {
  assert.throws(() => new SlotMap([["x", "u"], ["x", "v"]]), /not bijective/u);
  assert.throws(() => new SlotMap([["x", "u"], ["y", "u"]]), /not bijective/u);
  const left = new SlotMap([["x", "u"]]);
  assert.throws(() => left.compose(SlotMap.identity(["v"])), /matching intermediate slots/u);
});

await test("alpha-renamed identity lambdas share an applied ID", () => {
  const graph = newGraph();
  const vx = graph.add(variable("x"));
  const vy = graph.add(variable("y"));
  const first = graph.add(lambda("x", vx));
  const second = graph.add(lambda("y", vy));
  assert.equal(first.id, second.id);
  assert.ok(first.slots.equals(second.slots));
  assert.equal(first.slots.size, 0);
  assert.equal(graph.lookup(lambda("y", vy))?.id, first.id);
  assert.equal(graph.lookup(number(0)), undefined);
});

await test("swapped free slots share a shape without adding a symmetry", () => {
  const graph = newGraph();
  const vx = graph.add(variable("x"));
  const vy = graph.add(variable("y"));
  const xy = graph.add(binary("add", vx, vy));
  const yx = graph.add(binary("add", vy, vx));
  assert.deepEqual([xy.id, [...xy.slots.values()], [...yx.slots.values()], graph.equivalent(xy, yx)], [yx.id, ["x", "y"], ["y", "x"], false]);
  assert.equal(graph.union(xy, yx), false);
  graph.rebuild();
  assert.equal(graph.equivalent(xy, yx), false);
});

await test("a surrounding use of x distinguishes f(x+y,x) from f(y+x,x)", () => {
  const graph = newGraph();
  const vx = graph.add(variable("x"));
  const vy = graph.add(variable("y"));
  const func = graph.add(variable("f"));
  const xy = graph.add(binary("add", vx, vy));
  const yx = graph.add(binary("add", vy, vx));
  const context = (sum: AppliedId): AppliedId => {
    const partial = graph.add(binary("app", func, sum));
    return graph.add(binary("app", partial, vx));
  };
  assert.notEqual(context(xy).id, context(yx).id);
});

await test("union with zero removes y from y*0 and from existing parent applications", () => {
  const graph = newGraph();
  const vy = graph.add(variable("y"));
  const zero = graph.add(number(0));
  const mul = binary("mul", vy, zero);
  const product = graph.add(mul);
  const parent = graph.add(binary("add", product, zero));
  assert.deepEqual([product.slots.values(), parent.slots.values()], [new Set(["y"]), new Set(["y"])]);
  assert.equal(graph.union(product, zero), true);
  graph.rebuild();
  assert.deepEqual([graph.resolve(product).slots.size, graph.resolve(parent).slots.size, graph.lookup(mul)?.id], [0, 0, graph.resolve(zero).id]);
});

await test("let binds only its body even when the initializer uses the same name", () => {
  const graph = newGraph();
  const vx = graph.add(variable("x"));
  const vz = graph.add(variable("z"));
  const bound = graph.add(letIn("x", vx, vx));
  const renamed = graph.add(letIn("z", vx, vz));
  assert.equal(graph.equivalent(bound, renamed), true);
  assert.equal(alphaKey(graph.extract(bound)), "(let x #0)");
});

await test("merging an unused let with its body removes the initializer's free slot", () => {
  const graph = newGraph();
  const vx = graph.add(variable("x"));
  const zero = graph.add(number(0));
  const unused = graph.add(letIn("z", vx, zero));
  assert.deepEqual(unused.slots.values(), new Set(["x"]));
  assert.equal(graph.union(unused, zero), true);
  graph.rebuild();
  assert.equal(graph.resolve(unused).slots.size, 0);
});

await test("rebuild merges pre-existing parents after a child union", () => {
  const graph = newGraph();
  const aa = graph.add(number(0));
  const bb = graph.add(number(1));
  const func = graph.add(variable("f"));
  const fa = graph.add(binary("app", func, aa));
  const fb = graph.add(binary("app", func, bb));
  assert.notEqual(fa.id, fb.id);
  assert.equal(graph.union(aa, bb), true);
  graph.rebuild();
  assert.deepEqual([graph.equivalent(fa, fb), graph.add(binary("app", func, aa)).id], [true, graph.add(binary("app", func, bb)).id]);
});

await test("union-find composes parameter renamings through multiple class moves", () => {
  const graph = newGraph();
  const [vx, vy] = ["x", "y"].map((slot) => graph.add(variable(slot)));
  const sum = graph.add(binary("add", vx, vy));
  const product = graph.add(binary("mul", vy, vx));
  const app = graph.add(binary("app", vy, vx));
  const use = graph.add(binary("app", app, app));
  // Give app more usages than the two merged arithmetic nodes.
  graph.add(binary("app", use, app));
  assert.deepEqual([graph.union(product, sum), graph.union(product, app)], [true, true]);
  graph.rebuild();
  assert.deepEqual([graph.resolve(sum).id, [...graph.resolve(product).slots.values()], graph.equivalent(sum, app)], [app.id, ["y", "x"], true]);
});

await test("AST-size extraction preserves a free slot under an alpha-renamed binder", () => {
  const graph = newGraph();
  const free = graph.add(variable("free"));
  const vx = graph.add(variable("x"));
  const sum = graph.add(binary("add", vx, free));
  const term = graph.add(lambda("x", sum));
  assert.equal(alphaKey(graph.extract(term)), "(λ (add #0 free))");
});

await test("AST-size extraction prefers a smaller alternative in a cyclic class", () => {
  const graph = newGraph();
  const zero = graph.add(number(0));
  const literal = graph.add(number(two));
  const big = graph.add(binary("add", literal, zero));
  assert.equal(alphaKey(graph.extract(big)), "(add 2 0)");
  assert.equal(graph.union(big, literal), true);
  graph.rebuild();
  assert.equal(alphaKey(graph.extract(big)), "2");
});

await test("extraction can select a different representative with a custom cost", () => {
  const graph = newGraph();
  const zero = graph.add(number(0));
  const literal = graph.add(number(two));
  const big = graph.add(binary("add", zero, zero));
  assert.equal(graph.union(big, literal), true);
  graph.rebuild();
  const preferSum: CostFunction<Node> = (node, costs) => node.kind === "num" && node.value === two ? two : 1 + Math.max(0, ...costs) / two;
  assert.equal(alphaKey(graph.extract(big, preferSum)), "(add 0 0)");
});

await test("a repair shrink re-canonicalizes a node that references its own class", () => {
  const graph = newGraph();
  const [vx, vy, vz, zero] = [variable("x"), variable("y"), variable("z"), number(0)].map((node) => graph.add(node));
  const product = graph.add(binary("mul", vy, zero));
  const sum = graph.add(binary("add", vx, vy));
  const otherSum = graph.add(binary("add", vx, vz));
  unionAndRebuild(graph, sum, graph.add(binary("app", otherSum, product)));
  unionAndRebuild(graph, product, zero);
  const readded = graph.add(binary("app", otherSum, zero));
  assert.ok(graph.equivalent(sum, readded));
});

await test("a same-class shrink without a move reaches parents", () => {
  const graph = newGraph();
  const [vx, vy, vz] = ["x", "y", "z"].map((name) => graph.add(variable(name)));
  const sum = graph.add(binary("add", vx, vy));
  const zero = graph.add(number(0));
  const parent = graph.add(binary("mul", sum, zero));
  const other = graph.add(binary("add", vx, vz));
  graph.union(sum, other);
  graph.rebuild();
  assert.equal(graph.resolve(parent).slots.size, 1);
});

await test("union shrinks whichever argument has the extra slots", () => {
  const graph = newGraph();
  const zero = graph.add(number(0));
  const vy = graph.add(variable("y"));
  const product = graph.add(binary("mul", vy, zero));
  assert.equal(graph.union(zero, product), true);
  graph.rebuild();
  assert.equal(graph.resolve(product).slots.size, 0);
});

await test("one rebuild drains a shrink cascade up to a grandparent", () => {
  const graph = newGraph();
  const zero = graph.add(number(0));
  const vy = graph.add(variable("y"));
  const product = graph.add(binary("mul", vy, zero));
  const parent = graph.add(binary("add", product, zero));
  const grandparent = graph.add(binary("app", parent, zero));
  graph.union(product, zero);
  graph.rebuild();
  assert.equal(graph.resolve(grandparent).slots.size, 0);
});

await test("the child slot order distinguishes app(x+y, y+x) from app(x+y, x+y)", () => {
  const graph = newGraph();
  const [vx, vy] = ["x", "y"].map((name) => graph.add(variable(name)));
  const forward = graph.add(binary("add", vx, vy));
  const backward = graph.add(binary("add", vy, vx));
  assert.notEqual(graph.add(binary("app", forward, backward)).id, graph.add(binary("app", forward, forward)).id);
});

await test("extraction picks the cheapest of many ready candidates", () => {
  const graph = newGraph();
  const values = "739158264".split("").map(Number);
  const ids = values.map((value) => graph.add(number(value)));
  for (const id of ids.slice(1)) { graph.union(ids[0], id); }
  graph.rebuild();
  const zero = graph.add(number(0));
  const root = graph.add(binary("mul", ids[0], zero));
  assert.equal(alphaKey(graph.extract(root, sumOfValues)), "(mul 1 0)");
});
