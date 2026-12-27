/* oxlint-disable node/no-process-env, eslint/no-magic-numbers, typescript/prefer-readonly-parameter-types -- the seeds of the suite, and others on request */
// Looks for false proofs by itself: random programs, each fn the prover accepts run on many inputs, its ensures and
// Every where evaluated apart from the prover. The suite runs two fixed seeds, which showed a false proof with or-patterns
// Read by their last alternative (10) and with a with's fns read after its block (1). LUMO_RANDOM=from:count searches
// Others.
import assert from "node:assert/strict";
import { test } from "node:test";
import { tried } from "./random/harness.ts";

const searched = (written: string): readonly number[] => {
  const [from, count] = written.split(":").map(Number);
  return Array.from({ length: count }, (_unused, index) => from + index);
};
const seeds = process.env.LUMO_RANDOM === undefined ? [1, 10] : searched(process.env.LUMO_RANDOM);

await test("no random fn the prover accepts is false when run", (context) => {
  const { failures, ...tally } = tried(seeds);
  context.diagnostic(JSON.stringify(tally));
  assert.deepEqual(failures.slice(0, 3), [], `${failures.length} false proofs`);
  assert.ok(tally.nontrivial > 0, "nothing was accepted, so nothing was tried");
});
