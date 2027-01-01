#!/usr/bin/env node
// CPU profile of a node program, as raw data an agent can query, and an SVG flamegraph for a human report.
//
//   node profile.mjs run <out-dir> -- <node args...>   profile one run (writes <out-dir>/*.cpuprofile), then report it
//   node profile.mjs read <file.cpuprofile | dir> [options]  report an existing profile, or every profile in a folder as one
//   A run whose program starts Node processes (a test suite) merges the profiles of all of them; pass
//   NODE_OPTIONS="--cpu-prof --cpu-prof-dir=<dir>" so the children write theirs too.
//
// Options:
//   --top <n>        rows per table (default 25)
//   --focus <regex>  callers and callees of the matching frames, with their share of the focus time
//   --folded <path>  write folded stacks ("a;b;c <microseconds>"), the input of every flamegraph tool
//   --svg <path>     also render a flamegraph with inferno-flamegraph (for a human report)
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const fail = (message) => { console.error(message); process.exit(2); };
const [command, ...rest] = process.argv.slice(2);
const option = (name, fallback) => { const at = rest.indexOf(name); return at === -1 ? fallback : rest[at + 1]; };

let files;
let file;
if (command === "run") {
  const split = rest.indexOf("--");
  if (split < 1) { fail("usage: profile.mjs run <out-dir> [options] -- <node args...>"); }
  const dir = rest[0];
  mkdirSync(dir, { recursive: true });
  const before = new Set(readdirSync(dir));
  const child = spawnSync(process.execPath, ["--cpu-prof", `--cpu-prof-dir=${dir}`, ...rest.slice(split + 1)], { stdio: "inherit" });
  if (child.status !== 0) { fail(`profiled program exited with status ${child.status} signal ${child.signal}`); }
  const fresh = readdirSync(dir).filter((name) => name.endsWith(".cpuprofile") && !before.has(name));
  if (fresh.length === 0) { fail(`no new .cpuprofile in ${dir}`); }
  file = dir;
  files = fresh.map((name) => path.join(dir, name));
} else if (command === "read" && rest[0] !== undefined) {
  file = rest[0];
  files = statSync(file).isDirectory() ? readdirSync(file).filter((name) => name.endsWith(".cpuprofile")).map((name) => path.join(file, name)) : [file];
} else {
  fail("usage: profile.mjs run <out-dir> [options] -- <node args...> | profile.mjs read <file.cpuprofile> [options]");
}

// Name plus file:line keeps two same-named emitted functions apart; lines are 1-based like an editor's.
const label = ({ callFrame: { functionName, url, lineNumber } }) => `${functionName || "(anonymous)"} ${url === "" ? "" : `${path.basename(url)}:${lineNumber + 1}`}`.trim();
const self = new Map();
const inclusive = new Map();
const folded = new Map();
const stacks = [];
let total = 0;
let samples = 0;
for (const one of files) {
  const profile = JSON.parse(readFileSync(one, "utf8"));
  samples += profile.samples.length;
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes) { for (const child of node.children ?? []) { parent.set(child, node.id); } }
  profile.samples.forEach((id, index) => {
    const weight = profile.timeDeltas[index] ?? 0;
    total += weight;
    const stack = [];
    for (let at = id; at !== undefined; at = parent.get(at)) { const node = nodes.get(at); if (node.callFrame.functionName !== "(root)") { stack.push(label(node)); } }
    stack.reverse();
    stacks.push({ stack, weight });
    const leaf = stack.at(-1) ?? "(root)";
    self.set(leaf, (self.get(leaf) ?? 0) + weight);
    for (const frame of new Set(stack)) { inclusive.set(frame, (inclusive.get(frame) ?? 0) + weight); }
    const key = stack.join(";");
    folded.set(key, (folded.get(key) ?? 0) + weight);
  });
}

const top = Number(option("--top", "25"));
const percent = (value) => `${(value / total * 100).toFixed(1).padStart(5)}%`;
const table = (title, map) => {
  console.log(`\n${title}`);
  for (const [frame, value] of [...map].sort((a, b) => b[1] - a[1]).slice(0, top)) { console.log(`${percent(value)} ${(value / 1000).toFixed(1).padStart(9)} ms  ${frame}`); }
};
console.log(`profile ${file}\nsampled ${(total / 1000).toFixed(1)} ms in ${samples} samples of ${files.length} profiles`);
table("self time (where the CPU was)", self);
table("inclusive time (what was on the stack)", inclusive);

const focus = option("--focus", undefined);
if (focus !== undefined) {
  const pattern = new RegExp(focus);
  const callers = new Map();
  const callees = new Map();
  let focused = 0;
  for (const { stack, weight } of stacks) {
    const at = stack.findIndex((frame) => pattern.test(frame));
    if (at === -1) { continue; }
    focused += weight;
    const caller = stack[at - 1] ?? "(root)";
    const callee = stack[at + 1] ?? "(self)";
    callers.set(caller, (callers.get(caller) ?? 0) + weight);
    callees.set(callee, (callees.get(callee) ?? 0) + weight);
  }
  console.log(`\nfocus /${focus}/: ${percent(focused)} of all samples (outermost match per stack)`);
  table("callers of the focus", callers);
  table("callees of the focus", callees);
}

const foldedPath = option("--folded", undefined);
const svgPath = option("--svg", undefined);
const foldedText = [...folded].map(([stack, weight]) => `${stack.replaceAll(" ", "_")} ${weight}`).join("\n");
if (foldedPath !== undefined) { writeFileSync(foldedPath, `${foldedText}\n`); console.log(`\nfolded stacks: ${foldedPath}`); }
if (svgPath !== undefined) {
  try {
    writeFileSync(svgPath, execFileSync("inferno-flamegraph", ["--countname", "us", "--title", path.basename(file)], { input: foldedText, maxBuffer: 1 << 30 }));
    console.log(`flamegraph: ${svgPath}`);
  } catch (error) {
    fail(`inferno-flamegraph failed (${error.code ?? error.status}); install it with: mise use cargo:inferno`);
  }
}
