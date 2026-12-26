import { declarations, read } from "./solver-terms.ts";
import type { Problem } from "#src/lumo/solver/syntax.ts";
import type { Vocabulary } from "./solver-terms.ts";
import assert from "node:assert/strict";
import { share } from "#src/lumo/solver/share.ts";
import { solve } from "#src/lumo/solver/solve.ts";
import { test } from "node:test";

// The steps a problem takes depend on what it says, not on how its objects were built.

const vocabulary: Vocabulary = { symbols: { "p": "Bool", "q": "Bool", "x": "Int", "y": "Int", "z": "Int" } };

const problem = (): Problem => ({
  datas: declarations(vocabulary),
  facts: ["(or (< x y) (and (= x y) (< y z)))", "(or (<= y z) (<= (+ y 1) z) (= y z))", "(<= y z)", "(or p (< x y))", "(=> p (< x y))"].map((fact) => read(vocabulary, fact)),
  goal: read(vocabulary, "(< x z)"),
});

// Inserts the keys of the object, and of every object under it, the other way round.
const reverseKeys = (value: unknown): void => {
  if (typeof value !== "object" || value === null) { return; }
  const entries = Object.entries(value);
  for (const [, child] of entries) { reverseKeys(child); }
  if (Array.isArray(value)) { return; }
  for (const [key] of entries) { Reflect.deleteProperty(value, key); }
  Object.assign(value, Object.fromEntries(entries.toReversed()));
};

await test("the order of an object's keys changes neither answer nor steps", () => {
  const expected = solve(problem());
  for (const turned of problem().facts.keys()) {
    const rebuilt = problem();
    reverseKeys(rebuilt.facts[turned]);
    assert.deepEqual(solve(rebuilt), expected, `keys of fact ${turned} reversed`);
  }
  const rebuilt = problem();
  reverseKeys(rebuilt);
  assert.deepEqual(solve(rebuilt), expected);
});

await test("one object used twice and two equal objects take the same steps", () => {
  const { datas, facts, goal } = problem();
  assert.deepEqual(solve({ datas, facts: [...facts, ...facts], goal }), solve({ datas, facts: [...facts, ...problem().facts], goal }));
  assert.deepEqual(solve({ datas, facts: [...facts, ...facts], goal }), solve({ datas, facts, goal }));
});

await test("the order of the facts changes neither answer nor steps", () => {
  const { datas, facts, goal } = problem();
  assert.deepEqual(solve({ datas, facts: facts.toReversed(), goal }), solve({ datas, facts, goal }));
});

await test("a term that was never shared has no rank", () => {
  // Formulas are named by rank, so one given another's would be taken for it.
  assert.throws(() => share(problem()).rank(read(vocabulary, "(or p q)")), /not shared/u);
});
