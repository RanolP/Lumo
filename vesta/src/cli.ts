#!/usr/bin/env node
import { type Built, type ExternSource, type Profile, buildModule } from "#vesta/pipeline.ts";
import { type Package, closureOf, externKey, readPackage } from "#vesta/package.ts";
import { globalName } from "../../bootstrap/src/link.ts";
import { type Edge, resolveDependencies } from "#vesta/dependencies.ts";
import { sha256 } from "lumo-cache/src/hash.ts";
import { Runtime, type TraceEntry } from "lumo-cache/src/runtime.ts";
import { type Target, parseTarget, targetDirectory } from "#vesta/target.ts";
import { type Zig, bootstrap, compilerDigest, resolveZig, sandboxAvailable } from "#vesta/toolchain.ts";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Store } from "lumo-cache/src/store.ts";
import { collectLimits, currentPlace, defaultCacheRoot, formerStoreNotice } from "lumo-cache/src/location.ts";
import { underHeapCap } from "#vesta/heap.ts";
import { importEmitted } from "../../bootstrap/src/target/emitted-module.ts";
import { coreModules, libraryDirectory } from "../../bootstrap/src/core-files.ts";
import { exactCommand, exactWords } from "../../bootstrap/runtime/exact-words.ts";
import { endFiles, flushFiles, io } from "../../bootstrap/runtime/io.ts";
import { reporterCapability } from "../../bootstrap/src/interface.ts";
import { reporterRuntime } from "../../bootstrap/runtime/reporter.ts";
import type { Ending } from "../../bootstrap/src/target/main-result.ts";
import { representsAsNumber } from "../../bootstrap/src/types/integers.ts";
import { testMain } from "../../bootstrap/src/test-main.ts";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

const usage = `usage:
  vesta build [<file>...] [--target ts|js|js:dts|c|c:<triple>]... [--release] [--check] [--no-sandbox]
  vesta run [<file>] [--target ...] [--release] [--no-sandbox] [--locked] [-- argument...]   what follows -- is the program's
  vesta test [--target ...] [--release] [--no-sandbox] [--locked]   run the #[test] fns of each module of the package
  vesta update [<name>...]   resolve every dependency, or the named ones, again and rewrite vesta.lock
  Without files, vesta builds the package whose vesta.toml is in the current directory.
  vesta why       explain the actions the last build ran
  vesta gc [--max-mb N] [--max-days N]`;

interface Options {
  readonly command: string;
  readonly files: readonly string[];
  // The arguments the program vesta run starts is given.
  readonly given: readonly string[];
  readonly targets: readonly Target[] | undefined;
  readonly profile: Profile;
  readonly check: boolean;
  readonly sandbox: boolean;
  readonly locked: boolean;
  readonly maxMegabytes: number;
  readonly maxDays: number;
}

const workspace = path.resolve(".vesta");
const tracePath = path.join(workspace, "trace.json");
const storeRoot = defaultCacheRoot();
const millisecondsPerDay = 86_400_000;
const bytesPerMegabyte = 1_048_576;
const defaultMaxMegabytes = collectLimits.maxBytes / bytesPerMegabyte;
const defaultMaxDays = collectLimits.maxAgeMilliseconds / millisecondsPerDay;
// A trap ends a program with 101 (ltir.typ, runtime).
const trapCode = 101;
// POSIX keeps the low 8 bits of an exit code.
const exitCodeBits = 8;

const parse = (argv: readonly string[]): Options => {
  const separator = argv.indexOf("--");
  const [command = "", ...rest] = separator === -1 ? argv : argv.slice(0, separator);
  const given = separator === -1 ? [] : argv.slice(separator + 1);
  if (separator !== -1 && command !== "run") {throw new Error(`only vesta run takes -- and a program's arguments\n${usage}`);}
  const files: string[] = [];
  const targets: Target[] = [];
  const flags = { profile: "dev" as Profile, check: false, sandbox: true, locked: false, maxMegabytes: defaultMaxMegabytes, maxDays: defaultMaxDays };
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
    else if (argument === "--locked") {flags.locked = true;}
    else if (argument === "--max-mb") {flags.maxMegabytes = Number(value());}
    else if (argument === "--max-days") {flags.maxDays = Number(value());}
    else if (argument.startsWith("--")) {throw new Error(`unknown option ${argument}\n${usage}`);}
    else {files.push(argument);}
  }
  return { command, files, given, targets: targets.length === 0 ? undefined : targets, ...flags };
};

const readTrace = async (): Promise<readonly TraceEntry[]> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(tracePath, "utf8"));
    return Array.isArray(parsed) ? parsed.filter((entry): entry is TraceEntry => typeof entry === "object" && entry !== null && "label" in entry) : [];
  } catch {
    return [];
  }
};

// The steps that ran and why, then how many queries of each kind ran and how many were kept.
const report = (trace: readonly TraceEntry[], compiled: Readonly<Record<string, { readonly hits: number; readonly misses: number }>> = {}): string => {
  const ran = trace.filter((entry) => !entry.cached);
  const lines = ran.map((entry) => `  ran ${entry.label}: ${entry.reason}`);
  const steps = Object.entries(compiled).toSorted(([one], [other]) => one.localeCompare(other)).map(([kind, { hits, misses }]) => `  ${kind}: ${misses} ran, ${hits} cached`);
  return [`${trace.length} actions, ${ran.length} ran, ${trace.length - ran.length} cached`, ...lines, ...steps].map((line) => `${line}\n`).join("");
};

const artifactPath = (name: string, target: Target): string => path.join(workspace, "out", targetDirectory(target), target.backend === "js" ? `${name}${target.mode === "ts" ? ".ts" : ".mjs"}` : name);
const declarationPath = (name: string, target: Target): string => path.join(workspace, "out", targetDirectory(target), `${name}.d.mts`);

// What to build: each named file as its own program, or else the package in the working directory, whose root module is the program.
type Files = readonly (readonly [string, string])[];
type Scope = Readonly<Record<string, string>>;
// A module name or import path with its longest leading run of segments that the scope names read in that scope: a
// package name may hold dots, as x.unicode.properties does.
const inScope = (scope: Scope, name: string): string => {
  const segments = name.split(".");
  for (let length = segments.length; length > 0; length -= 1) {
    const mapped = scope[segments.slice(0, length).join(".")];
    if (mapped !== undefined) {return [mapped, ...segments.slice(length)].join(".");}
  }
  return name;
};
interface Job { readonly output: string; readonly module: string; readonly package: string; readonly files: Files; readonly scope?: Scope; readonly imports: readonly { readonly name: string; readonly package: string; readonly files: Files; readonly scope?: Scope }[]; readonly program: boolean; readonly ending?: Ending; readonly externs?: ReadonlyMap<string, ExternSource>; readonly externKey?: (name: string) => { readonly key: string; readonly manifest: string } }

// Under vesta test, each module of the package that declares #[test] fns becomes a program: its files and the main lumo test
// makes for it, which vesta writes under .vesta/test.
const testJobs = async (jobs: readonly Job[], own: ReadonlySet<string>): Promise<readonly Job[]> => {
  const made = await Promise.all(jobs.filter((job) => own.has(job.module)).map(async (job): Promise<readonly Job[]> => {
    const texts = await Promise.all(job.files.map(async ([, file]) => readFile(file, "utf8")));
    const source = texts.map((text) => text.endsWith("\n") ? text : `${text}\n`).join("");
    const main = ((): string | undefined | Error => {
      try {
        return testMain(source);
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      }
    })();
    // A module that does not parse builds as it is, so elaboration reports the error at its file and line.
    if (main instanceof Error) {
      if (/^\d+:\d+: /u.test(main.message)) {return [job];}
      throw new Error(`module ${job.module}: ${main.message}`, { cause: main });
    }
    if (main === undefined) {return [];}
    const file = path.join(workspace, "test", `${job.module}.lumo`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, main);
    return [{ ...job, output: `test-${job.module}`, files: [...job.files, [`.vesta/test/${job.module}.lumo`, file]], program: true, ending: "test" }];
  }));
  return made.flat();
};
const plan = async (options: Options): Promise<{ readonly jobs: readonly Job[]; readonly targets: readonly Target[] }> => {
  if (options.files.length > 0) {
    const jobs = options.files.map((file): Job => {
      const name = path.basename(file, path.extname(file));
      // Without a manifest, a file's module is its own package, named as the module is.
      return { output: name, module: name, package: name, files: [[path.basename(file), path.resolve(file)]], imports: [], program: true };
    });
    return { jobs, targets: options.targets ?? [parseTarget("c")] };
  }
  const found = await readPackage(process.cwd());
  const graph = await resolveDependencies(found, { storeRoot, locked: options.locked, update: false });
  const program = found.manifest.name;
  const packages: readonly Package[] = [found, ...graph.packages];
  const edges = new Map<Package, ReadonlyMap<string, Edge>>([[found, graph.dependencies], ...graph.packages.map((owner): readonly [Package, ReadonlyMap<string, Edge>] => [owner, owner.dependencies])]);
  // A package's modules keep its name unless the graph holds it from more than one source; then each copy's names carry
  // a hash of its locator, so both link into one program.
  const copies = (name: string): number => graph.packages.filter((owner) => owner.manifest.name === name).length;
  const internal = new Map<Package, string>([[found, program], ...graph.packages.map((owner): readonly [Package, string] => [owner, copies(owner.manifest.name) > 1 ? `${owner.manifest.name}__${sha256(owner.locator.reference).slice(0, 8)}` : owner.manifest.name])]);
  for (const owner of graph.packages.filter((candidate) => copies(candidate.manifest.name) > 1 && candidate.manifest.externs.some((declared) => declared.c.length > 0))) {
    // Cargo's `links` rule: two copies of one C library would define the same symbols.
    throw new Error(`package ${owner.manifest.name} implements caps in C and comes from more than one source (${graph.packages.filter((candidate) => candidate.manifest.name === owner.manifest.name).map((candidate) => candidate.locator.reference).join(", ")}); depend on it from one source`);
  }
  // A module's import paths start with its own package's name or one of its dependency keys.
  const scopeOf = (owner: Package): Readonly<Record<string, string>> => Object.fromEntries([[owner.manifest.name, internal.get(owner) ?? owner.manifest.name], ...[...edges.get(owner) ?? []].map(([key, edge]): readonly [string, string] => [key, internal.get(edge.target) ?? key])]);
  // A file's display name is its path in the package, after `@name/` for a dependency; it is also its name as an action input.
  const display = (owner: Package, file: string): string => `${owner === found ? "" : `@${internal.get(owner) ?? owner.manifest.name}/`}${path.relative(owner.root, file).split(path.sep).join("/")}`;
  const modules = packages.flatMap((owner) => {
    const scope = scopeOf(owner);
    return owner.modules.map((module) => ({ name: inScope(scope, module.name), package: internal.get(owner) ?? owner.manifest.name, files: module.files, imports: module.imports.map((imported) => inScope(scope, imported)), owner, scope }));
  });
  const files = (module: (typeof modules)[number]): Files => module.files.map((file) => [display(module.owner, file), file]);
  // Each package implements its own caps, which main requires by their LTIR names.
  const ownFile = (owner: Package, file: string): readonly [string, string] => [display(owner, path.resolve(owner.root, file)), path.resolve(owner.root, file)];
  const externs = new Map(packages.flatMap((owner) => owner.manifest.externs.map((declared): readonly [string, ExternSource] => {
    const module = inScope(scopeOf(owner), declared.module);
    return [globalName(module, declared.capability), { key: declared.key, c: declared.c.map((file) => ownFile(owner, file)), js: declared.js === undefined ? undefined : ownFile(owner, declared.js) }];
  })));
  const described = packages.map((owner) => ({ name: internal.get(owner) ?? owner.manifest.name, manifest: owner === found ? "vesta.toml" : display(owner, path.join(owner.root, "vesta.toml")), modules: modules.filter((module) => module.owner === owner).map((module) => module.name) }));
  for (const module of modules.filter((candidate) => candidate.owner !== found)) {
    if (modules.some((candidate) => candidate.owner === found && candidate.name === module.name)) {throw new Error(`module ${module.name} of dependency ${module.owner.manifest.name} clashes with a module of ${program}`);}
  }
  // The linker links every module of every package a module reaches, as Rust compiles every module of a crate, so a job
  // Carries the modules of its own package, of each package they import, and so on until no new package is reached.
  const linkedWith = (module: (typeof modules)[number]): readonly (typeof modules)[number][] => {
    const owners = new Set([module.owner]);
    const reach = (): readonly (typeof modules)[number][] => [...new Set(modules.filter((member) => owners.has(member.owner)).flatMap((member) => closureOf(modules, member.name)))];
    let linked = reach();
    while (linked.some((member) => !owners.has(member.owner))) {
      for (const member of linked) { owners.add(member.owner); }
      linked = reach();
    }
    return linked;
  };
  const all = modules.map((module): Job => ({
    output: program, module: module.name, package: module.package, files: files(module), scope: module.scope, program: module.name === program, externs, externKey: (name) => externKey(name, described),
    imports: linkedWith(module).filter((imported) => imported.name !== module.name).map((imported) => ({ name: imported.name, package: imported.package, files: files(imported), scope: imported.scope })),
  }));
  const jobs = options.command === "test" ? await testJobs(all, new Set(modules.filter((module) => module.owner === found).map((module) => module.name))) : all;
  return { jobs, targets: options.targets ?? found.manifest.targets.map((target) => parseTarget(target)) };
};

const build = async (options: Options): Promise<{ readonly store: Store; readonly built: readonly (readonly [string, Target, Built])[] }> => {
  const { jobs, targets: planned } = await plan(options);
  const targets = options.command === "build" ? planned : planned.slice(0, 1);
  const store = await Store.open(storeRoot);
  const sandboxed = options.sandbox && targets.some((target) => target.backend === "c");
  if (sandboxed && !await sandboxAvailable()) {throw new Error("vesta cannot isolate C actions here (it needs Linux user namespaces through unshare); pass --no-sandbox to build without isolation");}
  let zig: Promise<Zig> | undefined = undefined;
  const runtime = { source: await store.put(await readFile(path.join(bootstrap, "runtime", "lumo.c"))), header: await store.put(await readFile(path.join(bootstrap, "runtime", "lumo.h"))) };
  // Core and std, each file named by its library and its path under that library's src.
  const core = await Promise.all((await coreModules()).map(async (module) => ({ name: module.name, package: module.package, files: await Promise.all(module.files.map(async (file): Promise<readonly [string, string]> => [path.relative(libraryDirectory, file).replace(`${path.sep}src${path.sep}`, "/"), await store.put(await readFile(file))])) })));
  const compiler = await compilerDigest(store);
  const queries = new Runtime(store, compiler, { check: options.check, previous: await readTrace() });
  const context = { queries, store, compiler, sandboxed, runtime, core, zig: async (): Promise<Zig> => {
    zig ??= resolveZig(store);
    const resolved = await zig;
    return resolved;
  } };
  try {
    const built = await Promise.all(jobs.flatMap((job) => targets.map(async (target): Promise<readonly [string, Target, Built]> => {
      const result = await buildModule(context, { name: job.module, package: job.package, files: job.files, imports: job.imports, ...job.scope === undefined ? {} : { scope: job.scope }, ...job.externs === undefined ? {} : { externs: job.externs }, ...job.externKey === undefined ? {} : { externKey: job.externKey } }, { target, profile: options.profile, program: job.program, ...job.ending === undefined ? {} : { ending: job.ending } });
      if (result.artifact !== undefined) {await store.materialize(result.artifact, artifactPath(job.output, target), result.executable);}
      if (result.declarations !== undefined) {await store.materialize(result.declarations, declarationPath(job.output, target), false);}
      return [job.output, target, result];
    })));
    return { store, built };
  } finally {
    await mkdir(workspace, { recursive: true });
    await writeFile(tracePath, `${JSON.stringify(queries.trace, undefined, 1)}\n`);
    process.stderr.write(report(queries.trace, queries.statistics()));
  }
};

// How a built program is started: what gives its exit code, main's result unless it is a test's, and its arguments.
interface Start { readonly ending?: Ending; readonly given: readonly string[] }
// Runs a JS program in this process, as a C binary would run: main's result, or under vesta test the report's counts, gives
// The exit code, and a trap gives 101 and ends the test that ran as crashed.
const executeJs = (main: (capabilities: typeof io) => unknown, { ending, given, wide }: Start & { readonly wide: boolean }): number => {
  const reporter = reporterRuntime(flushFiles);
  try {
    const words = exactWords(given);
    const result = main(() => ({ ...io({ words, wide }), [reporterCapability]: reporter }));
    flushFiles();
    if (ending === "test") {return reporter.summary();}
    return typeof result === "number" || typeof result === "bigint" ? Number(BigInt.asUintN(exitCodeBits, BigInt(result))) : 0;
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("lumo: ")) {throw error;}
    flushFiles();
    reporter.crashed();
    process.stderr.write(`${error.message}\n`);
    return trapCode;
  }
};

const execute = async (name: string, target: Target, start: Start): Promise<number> => {
  const artifact = artifactPath(name, target);
  if (target.backend === "js") {
    const module = await importEmitted(`${pathToFileURL(artifact).href}?v=${Date.now()}`);
    if (module === undefined) {throw new Error(`${name} does not declare fn main`);}
    return endFiles(executeJs(module.main, { ...start, wide: !representsAsNumber("usize", target.pointerWidth) }));
  }
  const [file, words] = exactCommand([artifact], start.given);
  const child = spawn(file, words, { stdio: "inherit" });
  const { promise, resolve } = Promise.withResolvers<number>();
  child.on("exit", (code, signal) => {
    resolve(code ?? (signal === null ? 1 : 128));
  });
  const code = await promise;
  return code;
};

// Once a day a build collects the store when it is done, so nothing it uses goes while it runs; then it closes the store.
const collectAfter = async (store: Store): Promise<void> => {
  try {
    await store.collectIfDue(collectLimits);
  } catch (error) {
    process.stderr.write(`vesta: collecting the cache failed: ${error instanceof Error ? error.message : String(error)}\n`);
  } finally {
    store.close();
  }
};

const main = async (): Promise<number> => {
  const options = parse(process.argv.slice(2));
  switch (options.command) {
    case "build": {
      const { store, built } = await build(options);
      await collectAfter(store);
      for (const [name, target, result] of built) {
        if (result.artifact !== undefined) {process.stdout.write(`${artifactPath(name, target)} (ltir ${result.ltir.slice(0, 12)}, artifact ${result.artifact.slice(0, 12)})\n`);}
        if (result.declarations !== undefined) {process.stdout.write(`${declarationPath(name, target)} (declarations ${result.declarations.slice(0, 12)})\n`);}
      }
      return 0;
    }
    case "run": {
      if (options.files.length > 1) {throw new Error(usage);}
      const { store, built } = await build(options);
      await collectAfter(store);
      const program = built.find(([, , result]) => result.artifact !== undefined);
      if (program === undefined) {throw new Error("nothing to run: the package has no root module");}
      const [name, target] = program;
      return execute(name, target, { given: options.given });
    }
    case "test": {
      if (options.files.length > 0) {throw new Error(usage);}
      const { store, built } = await build(options);
      await collectAfter(store);
      if (built.length === 0) {throw new Error("no module of the package declares a #[test] fn");}
      // One module's tests at a time, so each report stays whole; the worst exit code is vesta's.
      return built.reduce(async (previous, [name, target]) => {
        const code = await previous;
        process.stdout.write(`${name.slice("test-".length)}\n`);
        return Math.max(code, await execute(name, target, { ending: "test", given: [] }));
      }, Promise.resolve(0));
    }
    case "update": {
      const found = await readPackage(process.cwd());
      const { packages } = await resolveDependencies(found, { storeRoot, locked: false, update: options.files.length === 0 ? true : new Set(options.files) });
      for (const resolved of packages) {process.stdout.write(`${resolved.manifest.name} ${resolved.locator.reference}\n`);}
      return 0;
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
  const notice = await formerStoreNotice(currentPlace(), storeRoot);
  if (notice !== undefined) {process.stderr.write(`vesta: ${notice}\n`);}
  process.exitCode = await (underHeapCap() ?? main());
} catch (error) {
  process.stderr.write(`vesta: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
