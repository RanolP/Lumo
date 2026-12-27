import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { annotations } from "#src/target/javascript-types.ts";
import { bounceRuntime } from "#src/target/javascript-bounces.ts";
import { executeFile } from "./reported.ts";
import { test } from "node:test";
import { tmpdir } from "node:os";

const tsc = decodeURIComponent(new URL("../node_modules/.bin/tsc", import.meta.url).pathname);

const stress = (typed: boolean): string => {
  const annotate = annotations(typed);
  return `${bounceRuntime(annotate)}
const convert = ${annotate(() => "<Item,>")}(value${annotate(() => ": [Item, bigint]")})${annotate(() => ": [Item, bigint]")} => [value[0], value[1] + 1n];
const cycle = ${annotate(() => "<Item,>")}(remaining${annotate(() => ": number")}, item${annotate(() => ": Item")})${annotate(() => ": [Item, bigint] | $ltir_Bounce<[Item, bigint]>")} => {
  if (remaining === 0) { return [item, 0n]; }
  return $ltir_converting_bounce(cycle${annotate(() => "<Item>")}, [remaining - 1, item], convert${annotate(() => "<Item>")}, (value) => value);
};
const result = $ltir_run(cycle(1_000_000, "item"));
if (result[0] !== "item" || result[1] !== 1_000_000n) { throw new Error("not every pending conversion ran"); }
const closed = $ltir_run($ltir_converting_bounce(cycle${annotate(() => "<string>")}, [3, "item"], convert${annotate(() => "<string>")}, (value) => value, (value)${annotate(() => ": [string, bigint]")} => [String(value[0]), BigInt(value[1])]));
if (closed[0] !== "item" || closed[1] !== 0n) { throw new Error("a conversion deeper than the closed one ran"); }
`;
};

await test("a million pending generic bounce conversions grow the pending array instead of the call stack", async () => {
  const directory = await mkdtemp(`${tmpdir()}/lumo-bounces-`);
  try {
    await Promise.all([writeFile(`${directory}/cycle.mjs`, stress(false)), writeFile(`${directory}/cycle.mts`, stress(true))]);
    await executeFile(tsc, ["--noEmit", "--strict", "--target", "es2024", "--module", "nodenext", "cycle.mts"], { cwd: directory });
    await executeFile(process.execPath, ["cycle.mjs"], { cwd: directory });
    await executeFile(process.execPath, ["cycle.mts"], { cwd: directory });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
