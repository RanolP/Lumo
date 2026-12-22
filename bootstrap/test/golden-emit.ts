import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { diff, inspect } from "node:util";
import type { Dialect } from "#src/compile.ts";
import type { Dirent } from "node:fs";
import type { ModuleSource } from "#src/link.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { emitArtifacts } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import path from "node:path";
import { readCoreModules } from "#src/core-files.ts";
import { toLtir } from "#src/compile.ts";

const bootstrap = path.resolve(import.meta.dirname, "..");
const baseline = path.join(import.meta.dirname, "golden");
const baselineLock = ".baseline-lock";
const previewFiles = 3;
const previewContext = 2;
const previewLines = 10;
const argvPrefix = 2;

// Keys name the input relative to bootstrap, and values give the first diagnostic line for that target.
const SKIPPED = {
  "module.c": new Map<string, string>([
    ["examples/catch-all.lumo", "main returns (String, String, String, String), but its result is the exit code: () or i32"],
    ["examples/conversions.lumo", "main returns (String, String, String, String, String, String, String, String, String, String), but its result is the exit code: () or i32"],
    ["examples/enum-match.lumo", "main returns i64, but its result is the exit code: () or i32"],
    ["examples/generic-mutual-tail.ltir", "main returns i64, but its result is the exit code: () or i32"],
    ["examples/handler-reuse.lmir", "main returns String, but its result is the exit code: () or i32"],
    ["examples/handler-reuse.ltir", "main returns String, but its result is the exit code: () or i32"],
    ["examples/hello.lmir", "main returns String, but its result is the exit code: () or i32"],
    ["examples/hello.ltir", "main returns String, but its result is the exit code: () or i32"],
    ["examples/integer-mul-div.lumo", "main returns (String, String, String, String, String, String, String), but its result is the exit code: () or i32"],
    ["examples/list.lmir", "main returns String, but its result is the exit code: () or i32"],
    ["examples/list.ltir", "main returns String, but its result is the exit code: () or i32"],
    ["examples/mutual.lmir", "main returns String, but its result is the exit code: () or i32"],
    ["examples/mutual.ltir", "main returns String, but its result is the exit code: () or i32"],
    ["examples/string-compare.lumo", "main returns (String, String, String, String, String, String, String, String), but its result is the exit code: () or i32"],
    ["examples/tag-list-to-int-list.ltir", "Maximum call stack size exceeded"],
    ["examples/tag-record-to-int-record.ltir", "main returns i64, but its result is the exit code: () or i32"],
    ["examples/tree-map.lumo", "main returns (String, String, String, String, String), but its result is the exit code: () or i32"],
    ["examples/tuple-alias.lumo", "main returns i64, but its result is the exit code: () or i32"],
    ["examples/vec.lumo", "main returns (String, String, String, String, String, String, String), but its result is the exit code: () or i32"],
    ["examples/with.lmir", "main returns String, but its result is the exit code: () or i32"],
    ["examples/with.ltir", "main returns String, but its result is the exit code: () or i32"],
    ["test/fixtures/alloc-abort.lumo", "main returns (String, String, String), but its result is the exit code: () or i32"],
    ["test/fixtures/compare-loop.lumo", "main returns String, but its result is the exit code: () or i32"],
    ["test/fixtures/division-by-zero.lumo", "main returns u8, but its result is the exit code: () or i32"],
    ["test/fixtures/division-overflow.lumo", "main returns i64, but its result is the exit code: () or i32"],
    ["test/fixtures/integer-overflow.lumo", "main returns u8, but its result is the exit code: () or i32"],
    ["test/fixtures/integer-underflow.lumo", "main returns u8, but its result is the exit code: () or i32"],
    ["test/fixtures/join-capture-consumed.lmir", "main returns String, but its result is the exit code: () or i32"],
    ["test/fixtures/list-map.lumo", "main returns String, but its result is the exit code: () or i32"],
    ["test/fixtures/literal-patterns.lumo", "main returns (i32, i32, i32, i32, i32, i32, i32, i32, i32), but its result is the exit code: () or i32"],
    ["test/fixtures/odd-width-integers.lumo", "main returns (i32, u32, i32, i32), but its result is the exit code: () or i32"],
    ["test/fixtures/narrow-parse.lumo", "main returns (String, String, String, String), but its result is the exit code: () or i32"],
    ["test/fixtures/raise-keeps-copied.lumo", "main returns (String, String), but its result is the exit code: () or i32"],
    ["test/fixtures/shadowing-type-names.lumo", "main returns String, but its result is the exit code: () or i32"],
    ["test/fixtures/shared-arm-moves.lumo", "main returns String, but its result is the exit code: () or i32"],
    ["test/fixtures/string-concat.lumo", "main returns String, but its result is the exit code: () or i32"],
    ["test/fixtures/wide-integer.lumo", "C representation of u65 is undecided: widths above 64 are not supported"],
  ]),
};

interface Input {
  readonly file: string;
  readonly source: string;
  readonly dialect: Dialect;
}

interface Output {
  readonly file: string;
  readonly text: string;
}

const discover = async (directory: string, dialects: readonly Dialect[]): Promise<readonly Input[]> => {
  const entries = await readdir(path.join(bootstrap, directory), { withFileTypes: true });
  return entries.toSorted((left: Readonly<Dirent>, right: Readonly<Dirent>) => left.name.localeCompare(right.name, "en")).flatMap((entry: Readonly<Dirent>) => {
    const dialect = dialects.find((candidate) => entry.name.endsWith(`.${candidate}`));
    if (!entry.isFile() || dialect === undefined) { return []; }
    return [{ file: entry.name, source: `${directory}/${entry.name}`, dialect }];
  });
};

const javascriptTargets = (program: Readonly<TypedProgram>, root: string | undefined): Readonly<Record<string, string>> => {
  const javascript = emitArtifacts(program, { root, mode: "js" }).module;
  const typescript = emitArtifacts(program, { root, mode: "ts" }).module;
  const { module, declarations } = emitArtifacts(program, { root, mode: "js:dts" });
  if (declarations === undefined || module !== javascript) { throw new Error("JavaScript emission differs when declarations are enabled or declarations are missing"); }
  return { "module.mjs": javascript, "module.ts": typescript, "module.d.mts": declarations };
};

const compile = ({ file, source, dialect }: Input, written: string, core: readonly ModuleSource[]): readonly Output[] => {
  const root = dialect === "lumo" ? path.basename(file, ".lumo") : undefined;
  const program = toLtir(written, dialect, { moduleName: root, core });
  const targets = { ...javascriptTargets(program, root) };
  if (!SKIPPED["module.c"].has(source)) { targets["module.c"] = emitC(program, { root }); }
  return Object.entries(targets).map(([target, text]: readonly [string, string]) => ({ file: path.join(file, `${target}.golden`), text }));
};

const generate = async (): Promise<readonly Output[]> => {
  const [examples, fixtures, core] = await Promise.all([discover("examples", ["lumo", "lmir", "ltir"]), discover("test/fixtures", ["lumo"]), readCoreModules()]);
  const inputs = [...examples, ...fixtures];
  if (new Set(inputs.map(({ file }) => file)).size !== inputs.length) { throw new Error("golden input filenames must be unique"); }
  const texts = await Promise.all(inputs.map(async ({ source }) => {
    const written = await readFile(path.join(bootstrap, source), "utf8");
    return written;
  }));
  return inputs.flatMap((input, index) => {
    try {
      return compile(input, texts[index], core);
    } catch (error) {
      throw new Error(`cannot emit ${input.source}`, { cause: error });
    }
  });
};

const isMissing = (error: unknown): boolean => typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";

const baselineFiles = async (): Promise<readonly string[]> => {
  try {
    const entries = await readdir(baseline, { recursive: true, withFileTypes: true });
    return entries.filter((entry: Readonly<Dirent>) => !entry.isDirectory()).map((entry: Readonly<Dirent>) => path.relative(baseline, path.join(entry.parentPath, entry.name))).filter((file) => file !== baselineLock).toSorted();
  } catch (error) {
    if (isMissing(error)) { return []; }
    throw error;
  }
};

const deleteLine = 1;
const insertLine = -1;
const markers = { [deleteLine]: "-", [insertLine]: "+", 0: " " };
type DiffLine = readonly [operation: keyof typeof markers, text: string];
const linesOf = (text: string): readonly string[] => text.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
const diffRange = (start: number, length: number): string => `${length === 0 ? start : start + 1},${length}`;

const unifiedHead = (file: string, previous: string, next: string): string => {
  const changes = diff(linesOf(previous), linesOf(next));
  const first = changes.findIndex(([operation]: DiffLine) => operation !== 0);
  if (first === -1) { return ""; }
  const start = Math.max(0, first - previewContext);
  const head = changes.slice(start, first + previewLines);
  const before = diffRange(start, head.filter(([operation]: DiffLine) => operation !== insertLine).length);
  const after = diffRange(start, head.filter(([operation]: DiffLine) => operation !== deleteLine).length);
  const body = head.map(([operation, line]: DiffLine) => `${markers[operation]}${line.endsWith("\n") ? line : `${line}\n\\ No newline at end of file\n`}`).join("");
  return `--- golden/${file}\n+++ generated/${file}\n@@ -${before} +${after} @@\n${body}`;
};

interface Changed {
  readonly status: "changed";
  readonly file: string;
  readonly previous: string;
  readonly next: string;
}

type Difference = Changed | Readonly<{ status: "missing" | "unexpected"; file: string }>;

const compare = async ({ file, text }: Output, exists: boolean): Promise<Difference | undefined> => {
  if (!exists) { return { status: "missing", file }; }
  const stored = await readFile(path.join(baseline, file));
  return stored.equals(Buffer.from(text)) ? undefined : { status: "changed", file, previous: stored.toString(), next: text };
};

const differences = async (outputs: readonly Output[]): Promise<readonly Difference[]> => {
  const existing = await baselineFiles();
  const known = new Set(existing);
  const expected = new Set(outputs.map(({ file }) => file));
  const checked = await Promise.all(outputs.map(async (output: Output) => {
    const change = await compare(output, known.has(output.file));
    return change;
  }));
  const extra = existing.filter((file) => !expected.has(file)).map((file) => ({ status: "unexpected", file }) satisfies Difference);
  return [...checked.filter((change) => change !== undefined), ...extra];
};

const report = (changes: readonly Difference[]): void => {
  for (const { status, file } of changes) { process.stderr.write(`${status}: golden/${file}\n`); }
  for (const { file, previous, next } of changes.filter((change: Difference) => change.status === "changed").slice(0, previewFiles)) {
    process.stderr.write(unifiedHead(file, previous, next));
  }
};

const check = async (outputs: readonly Output[]): Promise<boolean> => {
  const changes = await differences(outputs);
  report(changes);
  return changes.length === 0;
};

const write = async (outputs: readonly Output[]): Promise<void> => {
  await Promise.all(outputs.map(async ({ file, text }: Output) => {
    const destination = path.join(baseline, file);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, text);
  }));
};

const assertUnlocked = async (): Promise<void> => {
  const lock = path.join(baseline, baselineLock);
  try {
    await access(lock);
  } catch (error) {
    if (isMissing(error)) { return; }
    throw error;
  }
  throw new Error(`golden baseline is locked by ${lock}`);
};

const readMode = (): "--write" | "--check" => {
  const [mode, ...extra] = process.argv.slice(argvPrefix);
  if (extra.length > 0 || (mode !== "--write" && mode !== "--check")) { throw new Error("usage: node test/golden-emit.ts <--write|--check>"); }
  return mode;
};

const main = async (): Promise<void> => {
  const mode = readMode();
  if (mode === "--write") { await assertUnlocked(); }
  const outputs = await generate();
  if (mode === "--write") { await write(outputs); }
  if (mode === "--check" && !await check(outputs)) { process.exitCode = 1; return; }
  process.stdout.write(`${mode === "--write" ? "Wrote" : "Matched"} ${outputs.length} golden files.\n`);
};

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`${inspect(error)}\n`);
    process.exitCode = 1;
  }
}

/**
 * Compares regenerated backend output with the baseline.
 * @returns {Promise<boolean>} Whether the files and their bytes match the baseline.
 */
export const checkGoldenEmit = async (): Promise<boolean> => check(await generate());
