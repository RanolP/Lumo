// Every suite of the repository but bootstrap's, whose `npm test` takes every core by itself: the packages of Lumo that
// Declare `#[test]` fns, and the packages of TypeScript. A suite uses one core, so they run side by side.
import { availableParallelism, totalmem } from "node:os";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const root = path.join(import.meta.dirname, "..", "..");
const vesta = path.join(root, "vesta", "src", "cli.ts");
const heapMegabytes = 4000;
const secondMilliseconds = 1000;

// These take minutes, the longest first, so they start before the others and none is left running alone at the end.
const long = ["packages/langue/e2e/lumo", "packages/langue", "packages/langue/e2e/lipir", "packages/langue/e2e/ltir", "packages/langue/e2e/lmir", "vesta"];
// These run on C too, after JS, whose run leaves the LTIR in the store.
const onC = new Set(["packages/langue-rt", "packages/x/optparse/tests", "packages/x/unicode/properties"]);

// The repository's files but the ignored ones, by their paths from the root.
const listed = await promisify(execFile)("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, maxBuffer: Infinity });
const files = listed.stdout.trim().split("\n");
const directoriesWith = (name: string): readonly string[] => files.filter((file) => path.basename(file) === name).map((file) => path.dirname(file));
const declaresTests = async (directory: string): Promise<boolean> => {
  const texts = await Promise.all(files.filter((file) => file.startsWith(`${directory}/src/`) && file.endsWith(".lumo")).map(async (file) => {
    const text = await readFile(path.join(root, file), "utf8");
    return text;
  }));
  return texts.some((text) => text.includes("#[test]"));
};

interface Suite { readonly directory: string; readonly commands: readonly (readonly string[])[] }
const suites = async (): Promise<readonly Suite[]> => {
  const packages = directoriesWith("vesta.toml");
  const tested = await Promise.all(packages.map(declaresTests));
  const lumo = packages.filter((_directory, index) => tested[index]).map((directory): Suite => ({ directory, commands: (onC.has(directory) ? ["js", "c"] : ["js"]).map((target) => [vesta, "test", "--target", target]) }));
  const typescript = directoriesWith("package.json").filter((directory) => directory !== "bootstrap")
    .map((directory): Suite => ({ directory, commands: [["--test", "test/*.test.ts"]] }));
  const all = [...lumo, ...typescript];
  const rank = ({ directory }: Suite): number => long.includes(directory) ? long.indexOf(directory) : long.length;
  return all.toSorted((left, right) => rank(left) - rank(right));
};

const run = async (directory: string, command: readonly string[]): Promise<boolean> => {
  const started = performance.now();
  const { passed, output } = await new Promise<{ readonly passed: boolean; readonly output: string }>((resolve) => {
    execFile(process.execPath, command, { cwd: path.join(root, directory), env: { ...process.env, VESTA_HEAP_MB: String(heapMegabytes) }, maxBuffer: Infinity }, (error, stdout, stderr) => { resolve({ passed: error === null, output: `${stdout}${stderr}` }); });
  });
  const target = command.at(-1) === "c" ? " on C" : "";
  process.stdout.write(`${passed ? "✓" : "✗"} ${directory}${target} (${Math.round((performance.now() - started) / secondMilliseconds)} s)\n${passed ? "" : output}`);
  return passed;
};

const runSuite = async ({ directory, commands: [command, ...rest] }: Suite): Promise<void> => {
  if (command === undefined) {return;}
  if (!await run(directory, command)) {process.exitCode = 1;}
  await runSuite({ directory, commands: rest });
};
const waiting = [...await suites()];
const worker = async (): Promise<void> => {
  const suite = waiting.shift();
  if (suite === undefined) {return;}
  await runSuite(suite);
  await worker();
};
// A suite may fill its heap, so a machine with little memory runs fewer at once.
const fitting = Math.max(1, Math.floor(totalmem() / (heapMegabytes * 2 ** 20)));
await Promise.all(Array.from({ length: Math.min(availableParallelism(), fitting) }, worker));
