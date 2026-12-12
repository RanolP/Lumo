#!/usr/bin/env node
// Time the `main` of an emitted JS module over input files; prints the JSON line ab.mjs reads.
//
//   node bench-main.mjs <module.mjs> [--reps 20] [--warmup 5] <input>...
//
// main is called as main(evidence, text) for each input's text, so the bench `fn main` takes one String.
// "result" is main's return value per input: equal results mean both builds did the same work.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const flag = (name, fallback) => { const at = args.indexOf(name); return at === -1 ? fallback : Number(args.splice(at, 2)[1]); };
const reps = flag("--reps", 20);
const warmup = flag("--warmup", 5);
const [module, ...files] = args;
if (module === undefined || files.length === 0) { console.error("usage: bench-main.mjs <module.mjs> [--reps n] [--warmup n] <input>..."); process.exit(2); }

const { main } = await import(pathToFileURL(module).href);
const inputs = files.map((file) => readFileSync(file, "utf8"));
const run = (text) => main(() => ({}), text);
const result = inputs.map((text) => String(run(text)));
for (let round = 0; round < warmup; round++) { inputs.forEach(run); }
const start = performance.now();
for (let round = 0; round < reps; round++) { inputs.forEach(run); }
console.log(JSON.stringify({ ms: (performance.now() - start) / reps, result }));
