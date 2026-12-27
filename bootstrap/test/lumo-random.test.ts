/* oxlint-disable node/no-process-env, eslint/no-magic-numbers, typescript/prefer-readonly-parameter-types -- the seeds of the suite, and others on request */
// Looks for false proofs by itself: random programs, each fn the prover accepts run on many inputs, its ensures and
// Every where evaluated apart from the prover. The suite runs three fixed seeds, which showed a false proof with
// Or-patterns read by their last alternative (156) and with a with's fns read after its block (40, 47).
// LUMO_RANDOM=from:count searches others.
import { chosenProgram, tried } from "./random/harness.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const searched = (written: string): readonly number[] => {
  const [from, count] = written.split(":").map(Number);
  return Array.from({ length: count }, (_unused, index) => from + index);
};
const seeds = process.env.LUMO_RANDOM === undefined ? [40, 47, 156] : searched(process.env.LUMO_RANDOM);

await test("no random fn the prover accepts is false when run", (context) => {
  const { failures, ...tally } = tried(seeds);
  context.diagnostic(JSON.stringify(tally));
  assert.deepEqual(failures.slice(0, 3), [], `${failures.length} false proofs`);
  // A search that accepts no contract, or none over what the prover once got wrong, has tried nothing.
  assert.ok(tally.nontrivial > 0 && tally.binding > 0 && tally.performing > 0, JSON.stringify(tally));
});

await test("no random fn over values chosen by matches and ifs that the prover accepts is false when run", (context) => {
  const { failures, ...tally } = tried(process.env.LUMO_RANDOM === undefined ? [1, 2, 3] : seeds, chosenProgram);
  context.diagnostic(JSON.stringify(tally));
  assert.deepEqual(failures.slice(0, 3), [], `${failures.length} false proofs`);
  assert.ok(tally.nontrivial > 0, JSON.stringify(tally));
});
