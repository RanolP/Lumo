#!/usr/bin/env node
// Alternate two benchmark commands and compare them run by run.
//
//   node ab.mjs [--runs 5] -- <baseline command...> --- <candidate command...>
//
// Each command runs in its own process and prints one JSON line on stdout: { "ms": <number>, "result": <any> }.
// "result" is what the measured work computed; the runs must agree on it, or the comparison measures different work.
// The order flips every run (A B, B A, ...) so warm-up and machine drift land on both sides.
import { loadavg } from "node:os";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const runsAt = args.indexOf("--runs");
const runs = runsAt === -1 ? 5 : Number(args[runsAt + 1]);
const start = args.indexOf("--");
const split = args.indexOf("---");
if (start === -1 || split === -1 || split < start) { console.error("usage: ab.mjs [--runs n] -- <baseline...> --- <candidate...>"); process.exit(2); }
const sides = { baseline: args.slice(start + 1, split), candidate: args.slice(split + 1) };

const measure = (name) => {
  const [program, ...rest] = sides[name];
  const child = spawnSync(program, rest, { encoding: "utf8", maxBuffer: 1 << 28 });
  const line = child.stdout.trim().split("\n").at(-1) ?? "";
  if (child.status !== 0) { console.error(`${name} exited ${child.status}\n${child.stderr}`); process.exit(1); }
  try { return JSON.parse(line); } catch { console.error(`${name} printed no JSON last line:\n${child.stdout}\n${child.stderr}`); return process.exit(1); }
};

const times = { baseline: [], candidate: [] };
const results = new Set();
console.log(`load before: ${loadavg().map((value) => value.toFixed(2)).join(" ")}`);
for (let run = 0; run < runs; run++) {
  for (const name of run % 2 === 0 ? ["baseline", "candidate"] : ["candidate", "baseline"]) {
    const { ms, result } = measure(name);
    times[name].push(ms);
    results.add(JSON.stringify(result));
    console.log(`run ${run + 1} ${name.padEnd(9)} ${ms.toFixed(2)} ms`);
  }
}
console.log(`load after: ${loadavg().map((value) => value.toFixed(2)).join(" ")}`);

const median = (values) => { const sorted = values.toSorted((a, b) => a - b); const mid = sorted.length >> 1; return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2; };
const ratios = times.candidate.map((value, index) => value / times.baseline[index]);
for (const name of ["baseline", "candidate"]) { console.log(`${name.padEnd(9)} median ${median(times[name]).toFixed(2)} ms, range ${Math.min(...times[name]).toFixed(2)}-${Math.max(...times[name]).toFixed(2)}`); }
console.log(`candidate/baseline per run: ${ratios.map((value) => value.toFixed(2)).join(" ")}; median ${median(ratios).toFixed(2)}`);
const spread = Math.max(...["baseline", "candidate"].map((name) => Math.max(...times[name]) / Math.min(...times[name])));
if (spread > 1.2) { console.log(`NOISE: one side's runs span ${spread.toFixed(2)}x; a ratio inside that span is not a result. Check the load lines, add runs, or quiet the machine`); }
if (results.size !== 1) { console.log(`RESULTS DIFFER across runs (${results.size} distinct): ${[...results].join(" | ")}`); process.exit(1); }
console.log(`results agree: ${[...results][0]}`);
