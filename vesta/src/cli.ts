#!/usr/bin/env node
import { type Built, type ExternSource, type Profile, buildModule } from "#vesta/pipeline.ts";
import { closureOf, externKey, readPackage } from "#vesta/package.ts";
import { Engine, type TraceEntry } from "#vesta/engine.ts";
import { type Target, parseTarget, targetName } from "#vesta/target.ts";
import { type Zig, bootstrap, compilerDigest, resolveZig, sandboxAvailable } from "#vesta/toolchain.ts";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Store } from "#vesta/store.ts";
import { homedir } from "node:os";
import { importEmitted } from "../../bootstrap/src/target/emitted-module.ts";
import { io } from "../../bootstrap/runtime/io.ts";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

const usage = `usage:
  vesta build [<file>...] [--target js|c|c:<triple>]... [--release] [--check] [--no-sandbox]
  vesta run [<file>] [--target ...] [--release] [--no-sandbox]
  Without files, vesta builds the package whose vesta.toml is in the current directory.
  vesta why       explain the actions the last build ran
  vesta gc [--max-mb N] [--max-days N]`;

interface Options {
  readonly command: string;
  readonly files: readonly string[];
  readonly targets: readonly Target[] | undefined;
  readonly profile: Profile;
  readonly check: boolean;
  readonly sandbox: boolean;
  readonly maxMegabytes: number;
  readonly maxDays: number;
}

const workspace = path.resolve(".vesta");
const tracePath = path.join(workspace, "trace.json");
const storeRoot = process.env.VESTA_HOME ?? path.join(process.env.XDG_CACHE_HOME ?? path.join(homedir(), ".cache"), "vesta");
const defaultMaxMegabytes = 4096;
const defaultMaxDays = 30;
const millisecondsPerDay = 86_400_000;
const bytesPerMegabyte = 1_048_576;

const parse = (argv: readonly string[]): Options => {
  const [command = "", ...rest] = argv;
  const files: string[] = [];
  const targets: Target[] = [];
  const flags = { profile: "dev" as Profile, check: false, sandbox: true, maxMegabytes: defaultMaxMegabytes, maxDays: defaultMaxDays };
  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    const value = (): string => {
      index += 1;
      const next = rest[index];
      if (next === undefined) {throw new Error(`${argument} needs a value\n${usage}`);}
      return next;
    };
    if (argument === "--target") {targets.push(parseTarget(value()));}
    else if (argument === "--release") {flags.profile = "release";}
    else if (argument === "--check") {flags.check = true;}
    else if (argument === "--no-sandbox") {flags.sandbox = false;}
    else if (argument === "--max-mb") {flags.maxMegabytes = Number(value());}
    else if (argument === "--max-days") {flags.maxDays = Number(value());}
    else if (argument.startsWith("--")) {throw new Error(`unknown option ${argument}\n${usage}`);}
    else {files.push(argument);}
  }
  return { command, files, targets: targets.length === 0 ? undefined : targets, ...flags };
};

const readTrace = async (): Promise<readonly TraceEntry[]> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(tracePath, "utf8"));
    return Array.isArray(parsed) ? parsed.filter((entry): entry is TraceEntry => typeof entry === "object" && entry !== null && "label" in entry) : [];
  } catch {
    return [];
  }
};

const report = (trace: readonly TraceEntry[]): string => {
  const ran = trace.filter((entry) => !entry.cached);
  const lines = ran.map((entry) => `  ran ${entry.label}: ${entry.reason}`);
  return `${trace.length} actions, ${ran.length} ran, ${trace.length - ran.length} cached\n${lines.join("\n")}${lines.length > 0 ? "\n" : ""}`;
};

const artifactPath = (name: string, target: Target): string => path.join(workspace, "out", targetName(target), target.backend === "js" ? `${name}.mjs` : name);

// What to build: each named file as its own program, or else the package in the working directory, whose root module is the program.
type Files = readonly (readonly [string, string])[];
interface Job { readonly output: string; readonly module: string; readonly files: Files; readonly imports: readonly { readonly name: string; readonly files: Files }[]; readonly program: boolean; readonly externs?: ReadonlyMap<string, ExternSource>; readonly externKey?: (name: string) => string }
const plan = async (options: Options): Promise<{ readonly jobs: readonly Job[]; readonly targets: readonly Target[] }> => {
  if (options.files.length > 0) {
    const jobs = options.files.map((file): Job => {
      const name = path.basename(file, path.extname(file));
      return { output: name, module: name, files: [[path.basename(file), path.resolve(file)]], imports: [], program: true };
    });
    return { jobs, targets: options.targets ?? [parseTarget("c")] };
  }
  const found = await readPackage(process.cwd());
  const files = (module: { readonly files: readonly string[] }): Files => module.files.map((file) => [path.relative(found.root, file).split(path.sep).join("/"), file]);
  const source = (file: string): readonly [string, string] => [file, path.resolve(found.root, file)];
  const externs = new Map([...found.manifest.externs].map(([name, declared]) => [name, { key: declared.key, c: declared.c.map((file) => source(file)), js: declared.js === undefined ? undefined : source(declared.js) }]));
  const jobs = found.modules.map((module): Job => ({
    output: found.manifest.name, module: module.name, files: files(module), program: module.name === found.manifest.name, externs, externKey: (name) => externKey(name, found.manifest.name, found.modules.map((candidate) => candidate.name)),
    imports: closureOf(found.modules, module.name).filter((imported) => imported.name !== module.name).map((imported) => ({ name: imported.name, files: files(imported) })),
  }));
  return { jobs, targets: options.targets ?? found.manifest.targets.map((target) => parseTarget(target)) };
};

const build = async (options: Options): Promise<{ readonly store: Store; readonly built: readonly (readonly [string, Target, Built])[] }> => {
  const { jobs, targets: planned } = await plan(options);
  const targets = options.command === "run" ? planned.slice(0, 1) : planned;
  const store = await Store.open(storeRoot);
  const sandboxed = options.sandbox && targets.some((target) => target.backend === "c");
  if (sandboxed && !await sandboxAvailable()) {throw new Error("vesta cannot isolate C actions here (it needs Linux user namespaces through unshare); pass --no-sandbox to build without isolation");}
  const engine = new Engine(store, { check: options.check, previous: await readTrace() });
  let zig: Promise<Zig> | undefined = undefined;
  const runtime = { source: await store.put(await readFile(path.join(bootstrap, "runtime", "lumo.c"))), header: await store.put(await readFile(path.join(bootstrap, "runtime", "lumo.h"))) };
  const context = { engine, store, compiler: await compilerDigest(store), sandboxed, runtime, zig: async (): Promise<Zig> => {
    zig ??= resolveZig(store);
    const resolved = await zig;
    return resolved;
  } };
  try {
    const built = await Promise.all(jobs.flatMap((job) => targets.map(async (target): Promise<readonly [string, Target, Built]> => {
      const result = await buildModule(context, { name: job.module, files: job.files, imports: job.imports, ...job.externs === undefined ? {} : { externs: job.externs }, ...job.externKey === undefined ? {} : { externKey: job.externKey } }, { target, profile: options.profile, program: job.program });
      if (result.artifact !== undefined) {await store.materialize(result.artifact, artifactPath(job.output, target), result.executable);}
      return [job.output, target, result];
    })));
    return { store, built };
  } finally {
    await mkdir(workspace, { recursive: true });
    await writeFile(tracePath, `${JSON.stringify(engine.trace, undefined, 1)}\n`);
    process.stderr.write(report(engine.trace));
  }
};

const execute = async (name: string, target: Target): Promise<number> => {
  const artifact = artifactPath(name, target);
  if (target.backend === "js") {
    const module = await importEmitted(`${pathToFileURL(artifact).href}?v=${Date.now()}`);
    if (module === undefined) {throw new Error(`${name} does not declare fn main`);}
    module.main(io);
    return 0;
  }
  const child = spawn(artifact, [], { stdio: "inherit" });
  const { promise, resolve } = Promise.withResolvers<number>();
  child.on("exit", (code, signal) => {
    resolve(code ?? (signal === null ? 1 : 128));
  });
  const code = await promise;
  return code;
};

const main = async (): Promise<number> => {
  const options = parse(process.argv.slice(2));
  switch (options.command) {
    case "build": {
      const { store, built } = await build(options);
      store.close();
      for (const [name, target, result] of built) {
        if (result.artifact !== undefined) {process.stdout.write(`${artifactPath(name, target)} (ltir ${result.ltir.slice(0, 12)}, artifact ${result.artifact.slice(0, 12)})\n`);}
      }
      return 0;
    }
    case "run": {
      if (options.files.length > 1) {throw new Error(usage);}
      const { store, built } = await build(options);
      store.close();
      const program = built.find(([, , result]) => result.artifact !== undefined);
      if (program === undefined) {throw new Error("nothing to run: the package has no root module");}
      const [name, target] = program;
      return execute(name, target);
    }
    case "why": {
      process.stdout.write(report(await readTrace()));
      return 0;
    }
    case "gc": {
      const store = await Store.open(storeRoot);
      const collected = await store.collect({ maxBytes: options.maxMegabytes * bytesPerMegabyte, maxAgeMilliseconds: options.maxDays * millisecondsPerDay });
      store.close();
      process.stdout.write(`removed ${collected.removed} entries, freed ${(collected.freedBytes / bytesPerMegabyte).toFixed(1)} MB\n`);
      return 0;
    }
    default: {
      throw new Error(usage);
    }
  }
};

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(`vesta: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
