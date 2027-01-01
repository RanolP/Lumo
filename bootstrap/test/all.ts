// The whole suite, as `npm test` runs it: as many worker processes as the machine has cores, each running many test files.
// `node --test` starts a process for each file, which compiles core and std again before its first test; here a worker does
// That once. A file still runs alone with `node --test test/name.test.ts`.
import { availableParallelism, tmpdir } from "node:os";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { spec as Spec } from "node:test/reporters";
import { once } from "node:events";
import path from "node:path";
import { run } from "node:test";

const directory = import.meta.dirname;
const names = await readdir(directory);
const files = names.filter((name) => name.endsWith(".test.ts")).toSorted().map((name) => path.join(directory, name));
const texts = await Promise.all(files.map(async (file) => {
  const text = await readFile(file, "utf8");
  return text;
}));
// The files that run whole programs take longest, so they go first, and no worker is left with one at the end.
const long = new Set(files.filter((_file, index) => /from "\.\/(?:lumo|reported|allocations|both-targets)\.ts"/u.test(texts[index] ?? "")));

const queue = await mkdtemp(path.join(tmpdir(), "lumo-tests-"));
// Workers and the programs they start inherit it: Node keeps the compiled compiler and stage0 parsers on disk, which
// Otherwise every process compiles again for most of a second before its first test.
process.env.NODE_COMPILE_CACHE ??= path.resolve(directory, "..", "out", ".node-compile-cache");
Object.assign(process.env, { LUMO_TEST_QUEUE: queue, LUMO_TEST_FILES: JSON.stringify([...long, ...files.filter((file) => !long.has(file))]) });
const worker = path.join(directory, "worker.ts");
const workers = Array.from({ length: Math.min(availableParallelism(), files.length) }, () => worker);
const tests = run({ files: workers, concurrency: workers.length });
tests.on("test:fail", () => { process.exitCode = 1; });
const report = tests.compose(new Spec());
report.pipe(process.stdout);
await once(report, "end");
// A worker that ends early leaves the rest to the others; were none left to take a file, its tests would be missed.
const taken = await readdir(queue);
if (taken.length !== files.length) {
  process.stdout.write(`${files.length - taken.length} test files did not run\n`);
  process.exitCode = 1;
}
await rm(queue, { recursive: true });
