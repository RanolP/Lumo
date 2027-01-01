import { type Hashes, act, step } from "#vesta/action.ts";
import type { Zig } from "#vesta/toolchain.ts";
import type { Store } from "lumo-cache/src/store.ts";
import type { Target } from "#vesta/target.ts";
import { type Diagnostic, type Emitted, type Input, type Ltir, type Module, type Options, type TargetOptions, build, check, emit, externCapabilities, ltirInterface, print, show } from "liblumoc";
import type { Ending } from "liblumoc/run";
import { exists } from "lumo-cache/src/store.ts";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { runZig } from "#vesta/toolchain.ts";
import type { Runtime } from "lumo-cache/src/runtime.ts";

type Dialect = "ltir" | "lmir" | "lumo";
type Profile = "dev" | "release";

interface Context {
  // The runtime of the build's steps and of the compiler's queries inside them, keyed under the compiler's digest: a Lumo
  // Step that runs again takes from it whatever its edit left alone (tooling.typ, 질의와 효과).
  readonly queries: Runtime;
  readonly store: Store;
  readonly compiler: string;
  // Zig is looked up only when a C target is built.
  readonly zig: () => Promise<Zig>;
  readonly sandboxed: boolean;
  readonly runtime: { readonly source: string; readonly header: string };
  // The modules of core, core.io among them, and of std, each with its package and its files as display name and blob
  // Hash. Every Lumo program links core, and the std modules it imports.
  readonly core: readonly Linked[];
}

interface Built { readonly ltir: string; readonly artifact: string | undefined; readonly declarations?: string; readonly executable: boolean }

const dialectOf = (file: string): Dialect => {
  const extension = path.extname(file).slice(1);
  if (extension === "ltir" || extension === "lmir" || extension === "lumo") {return extension;}
  throw new Error(`${file}: vesta builds .lumo, .lmir and .ltir files`);
};

const text = (inputs: ReadonlyMap<string, Buffer>, name: string): string => {
  const bytes = inputs.get(name);
  if (bytes === undefined) {throw new Error(`internal error: action input ${name} is missing`);}
  return bytes.toString("utf8");
};

const optimization: Readonly<Record<Profile, readonly string[]>> = { dev: ["-O1", "-g"], release: ["-O2"] };

type Files = readonly (readonly [string, string])[];
// The files of one module, in the order they are concatenated, each as its display name and blob hash, and in a package
// the files of every module it imports.
// Each module's scope maps its import paths' first segments to module names, so two copies of a package stay apart.
type Scope = Readonly<Record<string, string>>;
// A module linked into a program, with the package that owns it: its internal name, which tells two copies apart. The
// Compiler takes the package as given, since a package name may hold dots.
interface Linked { readonly name: string; readonly package: string; readonly files: Files; readonly scope?: Scope }
interface Sources { readonly moduleName: string; readonly package: string; readonly dialect: Dialect; readonly files: Files; readonly scope: Scope | undefined; readonly imports: readonly Linked[] }

// What a step of the compiler gives, or the end of the build with what is wrong with the program.
const got = <Value>(diagnostics: readonly Diagnostic[], value: Value | undefined): Value => {
  if (value === undefined) {throw new Error(diagnostics.map((diagnostic) => show(diagnostic)).join("\n"));}
  return value;
};

// Lumo source to canonical LTIR and its interface. Only this action reads source text, so everything after it keys on LTIR.
// A Lumo module, or one that imports others, links them and becomes the program's root, whose main the program starts at;
// Another file compiles alone in its own dialect and names its main main.
const rootOf = ({ moduleName, dialect, imports }: Pick<Sources, "dialect" | "imports" | "moduleName">): string | undefined => imports.length > 0 || dialect === "lumo" ? moduleName : undefined;

// The checked LTIR of a module. A step that made it in this process hands it over; one that is kept reads its text back
// When a target's code is to be made of it, which a build with everything kept never asks.
type Program = () => Ltir;
const readBack = (context: Context, printed: string, root: string | undefined): Program => {
  let read: Ltir | undefined = undefined;
  return () => {
    if (read === undefined) {
      const bytes = context.store.getSync(printed);
      if (bytes === undefined) {throw new Error("internal error: the LTIR of a kept step is not in the store");}
      const { diagnostics, ltir } = build({ dialect: "ltir", file: { name: "main.ltir", text: bytes.toString("utf8") }, root }, { queries: context.queries });
      read = got(diagnostics, ltir);
    }
    return read;
  };
};

// What a module's action gives. A module that builds no artifact is only checked, as far as the front end checks it: its
// LMIR is not optimized or lowered to LTIR, which only an artifact needs (tooling.typ, 증분 검사).
const compiled = (input: Input, finish: boolean, options: Options): { readonly outputs: Readonly<Record<string, string>>; readonly value: Program | undefined } => {
  if (!finish && !("dialect" in input)) {
    const { diagnostics } = check(input, options);
    return { outputs: got(diagnostics, diagnostics.length === 0 ? { checked: "ok\n" } : undefined), value: undefined };
  }
  const { diagnostics, ltir } = build(input, options);
  const built = got(diagnostics, ltir);
  return { outputs: { ltir: print(built), interface: `${JSON.stringify(ltirInterface(built), undefined, 1)}\n`, externs: `${JSON.stringify(externCapabilities(built))}\n` }, value: () => built };
};

// A package module links with the modules it imports; a single file compiles alone in its own dialect. Finish says
// Whether the module builds an artifact, which needs its LTIR.
const elaborate = async (context: Context, sources: Sources, finish: boolean): Promise<{ readonly outputs: Hashes; readonly program: Program | undefined }> => {
  const { moduleName, package: owner, dialect, files, scope, imports } = sources;
  const modules: readonly Linked[] = [{ name: moduleName, package: owner, files, ...scope === undefined ? {} : { scope } }, ...imports, ...dialect === "lumo" ? context.core : []];
  const checking = !finish && rootOf(sources) !== undefined;
  const { outputs, value: program } = await step<Program | undefined>(context, {
    kind: checking ? "lumo.check" : "lumo.ltir", label: `${checking ? "check" : "ltir"} ${moduleName}`, tool: context.compiler,
    args: { dialect, moduleName, modules: modules.map((module) => ({ name: module.name, package: module.package, files: module.files.map(([name]) => name), scope: module.scope ?? {} })) },
    inputs: Object.fromEntries(modules.flatMap((module) => module.files)),
    read: ({ ltir }) => (ltir === undefined ? undefined : readBack(context, ltir, rootOf(sources))),
    run: async (inputs) => {
      await Promise.resolve();
      const read = (module: Linked): Module => ({ ...module, files: module.files.map(([name]) => ({ name, text: text(inputs, name) })) });
      const [first = { name: moduleName, text: "" }] = read(modules[0] ?? { name: moduleName, package: owner, files: [] }).files;
      const input = dialect === "lumo" || imports.length > 0 ? { root: moduleName, modules: modules.map((module) => read(module)) } : { dialect, file: first };
      return compiled(input, finish, { queries: context.queries });
    },
  });
  return { outputs, program };
};

const zigAction = async (context: Context, inputs: Hashes, command: { readonly label: string; readonly kind: string; readonly arguments: readonly string[]; readonly output: string }): Promise<string> => {
  const zig = await context.zig();
  const outputs = await act(context, {
    // Unsandboxed outputs carry host paths, so they are keyed apart from sandboxed ones.
    kind: command.kind, label: command.label, tool: `${zig.digest}:${context.sandboxed ? "fixed-paths-v1" : "host-paths"}`, args: command.arguments, inputs,
    run: async (files) => {
      const produced = await runZig({ store: context.store, zig, sandboxed: context.sandboxed }, files, { arguments: command.arguments, outputs: [command.output] });
      return produced;
    },
  });
  const hash = outputs[command.output];
  if (hash === undefined) {throw new Error(`internal error: ${command.label} produced no ${command.output}`);}
  return hash;
};

// The extern code of one cap: a manifest entry's files by display name and path, for each backend.
interface ExternSource { readonly key: string; readonly c: Files; readonly js: readonly [string, string] | undefined }

// The extern files the target links for each cap main requires, as display name and blob hash; a cap without code for the
// target's backend stops the build here, before anything runs without it.
const externFiles = async (context: Context, required: readonly string[], declared: { readonly externs?: ReadonlyMap<string, ExternSource>; readonly externKey?: (name: string) => { readonly key: string; readonly manifest: string } }, backend: Target["backend"]): Promise<ReadonlyMap<string, Files>> => {
  const linked = await Promise.all(required.map(async (ltir): Promise<readonly [string, Files]> => {
    const source = declared.externs?.get(ltir);
    const { key: name, manifest } = declared.externKey?.(ltir) ?? { key: ltir, manifest: "vesta.toml" };
    const files = backend === "c" ? source?.c ?? [] : source?.js === undefined ? [] : [source.js];
    if (files.length === 0) {throw new Error(`main requires cap ${source?.key ?? name}, which has no ${backend} implementation; add ${backend === "c" ? 'c = "file.c"' : 'js = "file.mjs"'} under [caps.${source?.key ?? name}] in ${manifest}`);}
    const stored = await Promise.all(files.map(async ([display, file]): Promise<readonly [string, string]> => {
      const hash = await storeFile(context.store, file).catch((error: unknown) => { throw new Error(`vesta.toml names ${display} under [caps.${name}], which cannot be read`, { cause: error }); });
      return [display, hash];
    }));
    return [ltir, stored];
  }));
  return new Map(linked);
};

// The LTIR an emit step reads: the hash of its text, which keys the step, and the program.
interface Elaborated { readonly ltir: string; readonly program: Program }

// A target's code for a program.
const codeOf = (program: Program, target: TargetOptions): Emitted & { readonly code: string } => {
  const found = emit(program(), target);
  return { ...found, code: got(found.diagnostics, found.code) };
};

const buildC = async (context: Context, { ltir, program: checked }: Elaborated, moduleName: string, { target, profile, externs, ending, root }: { readonly target: Extract<Target, { readonly backend: "c" }>; readonly profile: Profile; readonly externs: Files; readonly ending: Ending | undefined; readonly root: string | undefined }): Promise<string> => {
  const { pointerWidth, triple } = target;
  const emitted = await act(context, {
    kind: "c.emit", label: `c ${moduleName} ${triple}`, tool: context.compiler, args: { pointerWidth, ...ending === undefined ? {} : { ending }, ...root === undefined ? {} : { root } }, inputs: { ltir },
    run: async () => {
      await Promise.resolve();
      return { c: codeOf(checked, { backend: "c", pointerWidth, ending }).code };
    },
  });
  const compile = ["cc", "-target", triple, ...optimization[profile], "-ffp-contract=off", "-c"];
  const [program, runtime] = await Promise.all([
    zigAction(context, { "main.c": emitted.c ?? "", "lumo.h": context.runtime.header }, { kind: "c.compile", label: `cc ${moduleName} ${triple}`, arguments: [...compile, "main.c", "-o", "main.o"], output: "main.o" }),
    zigAction(context, { "lumo.c": context.runtime.source, "lumo.h": context.runtime.header }, { kind: "c.compile", label: `cc runtime ${triple}`, arguments: [...compile, "lumo.c", "-o", "lumo.o"], output: "lumo.o" }),
  ]);
  // Each extern file compiles on its own, under its base name, with lumo.h beside it for the runtime's types.
  const objects = await Promise.all(externs.map(async ([display, hash], index) => {
    const name = `${index}-${path.posix.basename(display)}`;
    const object = await zigAction(context, { [name]: hash, "lumo.h": context.runtime.header }, { kind: "c.compile", label: `cc ${display} ${triple}`, arguments: [...compile, name, "-o", `${name}.o`], output: `${name}.o` });
    return [`${name}.o`, object] as const;
  }));
  return zigAction(context, { "main.o": program, "lumo.o": runtime, ...Object.fromEntries(objects) }, { kind: "c.link", label: `link ${moduleName} ${triple}`, arguments: ["cc", "-target", triple, ...optimization[profile], "main.o", "lumo.o", ...objects.map(([name]) => name), "-o", "program"], output: "program" });
};

// Host cap modules are JavaScript data URLs. The emitter types the operation bundles where main receives them.
const emitJs = (program: Program, inputs: ReadonlyMap<string, Buffer>, names: readonly string[], { root: _root, ...target }: Omit<Extract<TargetOptions, { readonly backend: "js" }>, "backend"> & { readonly root?: string }): Record<string, string> => {
  const hostCaps = names.map((key) => ({ key, url: `data:text/javascript;base64,${Buffer.from(text(inputs, `${key}.mjs`)).toString("base64")}` }));
  const { code, declarations } = codeOf(program, { ...target, backend: "js", hostCaps });
  return { module: code, ...declarations === undefined ? {} : { declarations } };
};

const buildJs = async (context: Context, { ltir, program }: Elaborated, { moduleName, target, externs, ending, root }: { readonly moduleName: string; readonly target: Extract<Target, { readonly backend: "js" }>; readonly externs: ReadonlyMap<string, Files>; readonly ending: Ending | undefined; readonly root: string | undefined }): Promise<Hashes> => {
  const { mode, pointerWidth } = target;
  const options = { pointerWidth, mode, ...ending === undefined ? {} : { ending }, ...root === undefined ? {} : { root } };
  if (externs.size === 0) { return act(context, {
    kind: "js.emit", label: `${mode} ${moduleName}`, tool: context.compiler, args: options, inputs: { ltir },
    run: async (inputs) => {
      await Promise.resolve();
      return emitJs(program, inputs, [], options);
    },
  }); }
  const names = [...externs.keys()];
  const bundled = await act(context, {
    kind: "js.bundle", label: `bundle ${moduleName}`, tool: `${context.compiler}:bundle-v2`, args: { ...options, capabilities: names },
    inputs: { ltir, ...Object.fromEntries(names.map((name) => [`${name}.mjs`, externs.get(name)?.[0]?.[1] ?? ""])) },
    run: async (inputs) => {
      await Promise.resolve();
      return emitJs(program, inputs, names, options);
    },
  });
  return bundled;
};

// The stat hint usually gives the hash without reading the file; the file is read only when its blob is not stored yet.
const storeFile = async (store: Store, file: string): Promise<string> => {
  const known = await store.fileHash(file);
  if (await exists(store.blobPath(known))) {return known;}
  const hash = await store.put(await readFile(file));
  return hash;
};

/**
 * Builds one module for one target through the store: LTIR always, and the target's artifact when the module is a program.
 * @param {Context} context The engine, store and tools.
 * @param {{ name: string, files: readonly (readonly [string, string])[] }} module The module name and its files as display name and path.
 * @param {{ target: Target, profile: Profile, program: boolean, ending: Ending }} options The target, the build profile, whether to
 * emit an artifact, and whether main's result or a test report ends the run.
 * @returns {Promise<Built>} The LTIR hash, and the artifact hash when one was built.
 */
const buildModule = async (context: Context, module: { readonly name: string; readonly package: string; readonly files: Files; readonly scope?: Scope; readonly imports?: readonly Linked[]; readonly externs?: ReadonlyMap<string, ExternSource>; readonly externKey?: (name: string) => { readonly key: string; readonly manifest: string } }, { target, profile, program, ending }: { readonly target: Target; readonly profile: Profile; readonly program: boolean; readonly ending?: Ending }): Promise<Built> => {
  const [first = ["", ""]] = module.files;
  const store = async (files: Files): Promise<Files> => Promise.all(files.map(async ([name, file]): Promise<readonly [string, string]> => [name, await storeFile(context.store, file)]));
  const linked = async (imported: Readonly<Linked>): Promise<Linked> => {
    const files = await store(imported.files);
    return imported.scope === undefined ? { name: imported.name, package: imported.package, files } : { name: imported.name, package: imported.package, files, scope: imported.scope };
  };
  const imports = await Promise.all((module.imports ?? []).map(linked));
  const sources = { moduleName: module.name, package: module.package, dialect: dialectOf(first[1]), files: await store(module.files), scope: module.scope, imports };
  const { outputs: { ltir = "", externs: required = "" }, program: checked } = await elaborate(context, sources, program);
  const root = rootOf(sources);
  if (!program || checked === undefined) {return { ltir, artifact: undefined, executable: false };}
  const names: unknown = JSON.parse(await context.store.text(required));
  const externs = await externFiles(context, Array.isArray(names) ? names.map(String) : [], module, target.backend);
  if (target.backend === "js") {
    const { module: artifact, declarations } = await buildJs(context, { ltir, program: checked }, { moduleName: module.name, target, externs, ending, root });
    return { ltir, artifact, ...declarations === undefined ? {} : { declarations }, executable: false };
  }
  return { ltir, artifact: await buildC(context, { ltir, program: checked }, module.name, { target, profile, externs: [...externs.values()].flat(), ending, root }), executable: true };
};

export { type Built, type Context, type ExternSource, type Profile, buildModule };
