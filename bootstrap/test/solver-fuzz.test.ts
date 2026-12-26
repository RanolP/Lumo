import { domain, mixed } from "./solver-mixed.ts";
import { linear, domain as linearDomain } from "./solver-linear.ts";
import { Random } from "./solver-random.ts";
import assert from "node:assert/strict";
import { differential } from "./solver-differential.ts";
import { satisfiable } from "./solver-satisfiable.ts";
import { solve } from "#src/lumo/solver/solve.ts";
import { test } from "node:test";

const seed = 20_261_227;
const count = 1000;
// Each answer must make up at least this share of a run for the run to mean anything.
const shares = 10;
const share = count / shares;

await test("the solver proves nothing brute force refutes, over formulas with functions and data", () => {
  const { counts, unsound } = differential({ domain, draw: mixed }, seed, count);
  assert.deepEqual(unsound, []);
  assert.ok(counts.proved > share && counts.refuted > share, JSON.stringify(counts));
});

await test("the solver decides linear integer systems as brute force does", () => {
  const { counts, unsound } = differential({ domain: linearDomain, draw: linear }, seed, count);
  assert.deepEqual(unsound, []);
  // Linear arithmetic is complete, so nothing true may be missed either.
  assert.deepEqual([counts["missed: counterexample"], counts["missed: step limit"]], [0, 0]);
  // Proofs that bounded inequalities have no integer solution count here: deciding that is the point.
  assert.ok(counts.proved + counts.vacuous > share && counts.refuted > share, JSON.stringify(counts));
});

const interpretations = 4000;

await test("the solver never proves false from facts an interpretation makes true", () => {
  const random = new Random(seed);
  const problems = Array.from({ length: interpretations }, () => satisfiable(random));
  const proved = problems.filter((problem) => solve(problem).proved);
  assert.equal(proved.length, 0, JSON.stringify(proved[0], (_key, value: unknown) => typeof value === "bigint" ? String(value) : value));
});
