---
name: optimization_pass
description: Use when making Lumo's generated code or the bootstrap compiler faster - measuring a codegen change end to end, comparing two compiler revisions on the same program, finding where generated code spends its time, or before claiming a speedup.
---

# Optimization pass

One pass: measure baseline and candidate on the same program, name the limiter from a profile, change the compiler, measure again. Scripts are in `scripts/` beside this file; each prints its usage when run without arguments.

## 1. Two builds of the same program

- Baseline compiler: `git worktree add --detach <scratchpad>/wt-base <rev>`; remove it with `git worktree remove` when the pass ends.
- Emit both with `scripts/emit-at.ts <checkout> <out.mjs> <root-module> <files...> [--module name=file] [--append "<lumo>"]`. It reproduces what vesta emits for the JS target.
- The bench entry goes in `--append` as `fn main(text: String): <int> = ...`, returning a value that proves the work happened. Example for a Langue-generated parser (`packages/langue/e2e/<lang>`): `fn main(text: String): usize = { let p = parse(text); p.errors.len() * 1000000000 + print(p.root).len() }` with `--module langue_rt=packages/langue-rt/src/lib.lumo`.

## 2. A/B timing

`node scripts/ab.mjs --runs 5 -- node scripts/bench-main.mjs base.mjs <inputs...> --- node scripts/bench-main.mjs cand.mjs <inputs...>`

- Runs alternate order per run, one process each; it exits 1 when the two sides computed different results.
- A `NOISE` line means the spread inside one side exceeds the difference: the ratio is not a result yet. This machine is shared with other agents and test suites, so check the load lines it prints and rerun when load jumped.
- Report median, range, the per-run ratio median and the load, plus the input set and its size.

## 3. Find the limiter before changing anything

`node scripts/profile.mjs run <dir> [--top n] [--focus <regex>] [--folded f] -- <node args...>` (or `read <file.cpuprofile>`).

- Read the self-time table first: it says where the CPU is. Inclusive time says which caller owns it. `--focus '<frame regex>'` lists a frame's callers and callees with their share.
- Frames are `name file:line` in the emitted module, so open that line to see what the code is.
- `--svg out.svg` renders a flamegraph for a human report only (needs `inferno-flamegraph`; `mise use cargo:inferno`). Explore with the tables and `--focus`.
- When the compiler's time is in `optimize`, `node ../.claude/skills/optimization_pass/scripts/egraph-report.ts [--top n] <file.lumo...>` (from `bootstrap/`) reports the e-graph runs as egglog does: per rule its matches, targets, unions that changed the graph, apply time and time per union, the runner's search and rebuild time, and the slowest functions with their stop reason. The LMIR rules drop a target the class already holds before the runner sees it, so work that rebuilds what the graph holds shows as a high time per union, not as targets without unions.

## 4. Change the compiler, then verify

- Optimizations of generated code are e-graph rewrite rules over the target's expression tree, not hand-written passes (example: `bootstrap/src/target/javascript-switch-rules.ts` over `simple-ts-ast.ts`).
- An intended output change regenerates the goldens: remove `bootstrap/test/golden/.baseline-lock`, `node test/golden-emit.ts --write`, recreate the lock, then read the golden diff to confirm only the intended shape changed.
- Gates in `bootstrap/`: `npm test`, `npx tsc --noEmit`, `npm run lint`.
- Rerun step 2 with the new build as candidate and report before/after with the limiter it targeted.

## Last measurement (2026-12-12, LTIR parser, JS target)

On 14.9 KB of `bootstrap/examples/*.ltir` plus one 11.7 KB file, the generated parser took 340-1100 ms against 1.5 ms for the hand parser in `bootstrap/src/parse.ts`. Self time: integer-op `apply` (BigInt round trips) about 10%, byte-region `read`/`write` (`Array.from`, `Object.assign` per byte) about 18%, GC about 6%; match dispatch was not in the top rows, so the tag-switch rule gained about 10%, inside the noise.

After the record-pattern switch rule (e7b711a), 7 alternating runs at load 1.7 put the generated parser at a 301 ms median against 328 ms before any switch rule (per-run ratio 0.85-0.96, median 0.95, every run faster, results identical); the bottlenecks above still dominate.

Runtime fast paths in `bootstrap/runtime/layout.ts` (`load` reads one slot directly; `read`/`write` loop instead of `Array.from` and `Object.assign`) and `bootstrap/runtime/io.ts` (`apply` hoists the range bigints and returns one bigint) took it to 222 ms against 344 ms (7 runs, ratio 0.59-0.68, median 0.64). The self table is flat now: GC 9%, then the generated lexer/parser functions at 3-6% each. A runtime edit also needs `node bootstrap/test/javascript-runtime-annotations.test.ts --write`, since the TS output splices type annotations into `Function#toString` by offset.

With usize and isize at 53 bits on the JS target (u53/i53 run as numbers, any uN/iN within Number.MAX_SAFE_INTEGER does), 7 runs at load 1.0 put it at 192 ms against 196 ms (ratio 0.92-1.10, median 0.98, results identical): inside the noise, since this parser's integer traffic was already mostly u32. The bench input is `bootstrap/examples/*.ltir` plus `probe/list16.ltir` in the session scratchpad; the 2.8 MB `ltir_syntax.ltir` there is emitted output, not an input, and runs for minutes.
