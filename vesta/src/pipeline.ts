import { type Hashes, act } from "#vesta/action.ts";
import type { Zig } from "#vesta/toolchain.ts";
import type { Store } from "lumo-cache/src/store.ts";
import type { Target } from "#vesta/target.ts";
import { emitArtifacts } from "../../bootstrap/src/target/javascript.ts";
import { emitC } from "../../bootstrap/src/target/c.ts";
import { externCapabilities, ltirInterface } from "../../bootstrap/src/interface.ts";
import { exists } from "lumo-cache/src/store.ts";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { print } from "../../bootstrap/src/print.ts";
import { runZig } from "#vesta/toolchain.ts";
import { type ModuleSource, ModuleError, linkLmir, linkLumo } from "../../bootstrap/src/link.ts";
import { validateLmir } from "../../bootstrap/src/typing/program.ts";
import { toLtir } from "../../bootstrap/src/compile.ts";
import type { Ending } from "../../bootstrap/src/target/main-result.ts";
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

// A module of several files is read as their concatenation (lumo.typ, 모듈); an error's line is mapped back to its file.
const concatenate = (files: readonly (readonly [string, string])[]): { readonly text: string; readonly locate: (message: string) => string } => {
  const starts: (readonly [string, number])[] = [];
  let line = 1;
  const joined = files.map(([name, content]) => {
    starts.push([name, line]);
    const terminated = content.endsWith("\n") ? content : `${content}\n`;
    line += terminated.split("\n").length - 1;
    return terminated;
  }).join("");
  const locate = (message: string): string => {
    const match = /^(\d+):(\d+): ([\s\S]*)$/u.exec(message);
    if (match === null) {return `${starts[0]?.[0] ?? "module"}: ${message}`;}
    const [, at = "1", column = "1", rest = ""] = match;
    const [name, first] = starts.findLast(([, begin]) => begin <= Number(at)) ?? ["module", 1];
    return `${name}:${Number(at) - first + 1}:${column}: ${rest}`;
  };
  return { text: joined, locate };
};

// Lumo source to canonical LTIR and its interface. Only this action reads source text, so everything after it keys on LTIR.
// A Lumo module, or one that imports others, links them and becomes the program's root, whose main the program starts at;
// Another file compiles alone in its own dialect and names its main main.
const rootOf = ({ moduleName, dialect, imports }: Pick<Sources, "dialect" | "imports" | "moduleName">): string | undefined => imports.length > 0 || dialect === "lumo" ? moduleName : undefined;

// What a module's action gives. A module that builds no artifact is only checked, as far as the front end checks it: its
// LMIR is not optimized or lowered to LTIR, which only an artifact needs (tooling.typ, 증분 검사).
const compiled = (context: Context, { moduleName, dialect, imports }: Pick<Sources, "dialect" | "imports" | "moduleName">, sources: readonly ModuleSource[], finish: boolean): Readonly<Record<string, string>> => {
  const root = rootOf({ moduleName, dialect, imports });
  if (!finish && root !== undefined) {
    validateLmir(linkLmir(sources, moduleName, { queries: context.queries }), context.queries);
    return { checked: "ok\n" };
  }
  const program = root === undefined ? toLtir(sources.find((source) => source.name === moduleName)?.source ?? "", dialect, { moduleName }) : linkLumo(sources, moduleName, { queries: context.queries });
  return { ltir: print(program), interface: `${JSON.stringify(ltirInterface(program), undefined, 1)}\n`, externs: `${JSON.stringify(externCapabilities(program, root))}\n` };
};

// A package module links with the modules it imports; a single file compiles alone in its own dialect. Finish says
// Whether the module builds an artifact, which needs its LTIR.
const elaborate = async (context: Context, sources: Sources, finish: boolean): Promise<Hashes> => {
  const { moduleName, package: owner, dialect, files, scope, imports } = sources;
  const modules: readonly Linked[] = [{ name: moduleName, package: owner, files, ...scope === undefined ? {} : { scope } }, ...imports, ...dialect === "lumo" ? context.core : []];
  const checking = !finish && rootOf(sources) !== undefined;
  const outputs = await act(context, {
    kind: checking ? "lumo.check" : "lumo.ltir", label: `${checking ? "check" : "ltir"} ${moduleName}`, tool: context.compiler,
    args: { dialect, moduleName, modules: modules.map((module) => ({ name: module.name, package: module.package, files: module.files.map(([name]) => name), scope: module.scope ?? {} })) },
    inputs: Object.fromEntries(modules.flatMap((module) => module.files)),
    run: async (inputs) => {
      await Promise.resolve();
      const joined = new Map(modules.map((module) => [module.name, concatenate(module.files.map(([name]) => [name, text(inputs, name)]))]));
      const locate = (module: string, error: unknown): string => joined.get(module)?.locate(error instanceof Error ? error.message : String(error)) ?? String(error);
      try {
        return compiled(context, sources, modules.map((module) => ({ name: module.name, package: module.package, source: joined.get(module.name)?.text ?? "", scope: module.scope ?? {} })), finish);
      } catch (error) {
        throw new Error(locate(error instanceof ModuleError ? error.module : moduleName, error), { cause: error });
      }
    },
  });
  return outputs;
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

const buildC = async (context: Context, ltir: string, moduleName: string, { target, profile, externs, ending, root }: { readonly target: Extract<Target, { readonly backend: "c" }>; readonly profile: Profile; readonly externs: Files; readonly ending: Ending | undefined; readonly root: string | undefined }): Promise<string> => {
  const { pointerWidth, triple } = target;
  const emitted = await act(context, {
    kind: "c.emit", label: `c ${moduleName} ${triple}`, tool: context.compiler, args: { pointerWidth, ...ending === undefined ? {} : { ending }, ...root === undefined ? {} : { root } }, inputs: { ltir },
    run: async (inputs) => {
      await Promise.resolve();
      return { c: emitC(toLtir(text(inputs, "ltir"), "ltir"), { pointerWidth, ending, root }) };
    },
  });
  const compile = ["cc", "-target", triple, ...optimization[profile], "-c"];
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
const emitJs = (inputs: ReadonlyMap<string, Buffer>, names: readonly string[], options: Parameters<typeof emitArtifacts>[1]): Record<string, string> => {
  const hostCaps = names.map((key) => ({ key, url: `data:text/javascript;base64,${Buffer.from(text(inputs, `${key}.mjs`)).toString("base64")}` }));
  const { module, declarations } = emitArtifacts(toLtir(text(inputs, "ltir"), "ltir"), { ...options, hostCaps });
  return { module, ...declarations === undefined ? {} : { declarations } };
};

const buildJs = async (context: Context, ltir: string, { moduleName, target, externs, ending, root }: { readonly moduleName: string; readonly target: Extract<Target, { readonly backend: "js" }>; readonly externs: ReadonlyMap<string, Files>; readonly ending: Ending | undefined; readonly root: string | undefined }): Promise<Hashes> => {
  const { mode, pointerWidth } = target;
  const options = { pointerWidth, mode, ...ending === undefined ? {} : { ending }, ...root === undefined ? {} : { root } };
  if (externs.size === 0) { return act(context, {
    kind: "js.emit", label: `${mode} ${moduleName}`, tool: context.compiler, args: options, inputs: { ltir },
    run: async (inputs) => {
      await Promise.resolve();
      return emitJs(inputs, [], options);
    },
  }); }
  const names = [...externs.keys()];
  const bundled = await act(context, {
    kind: "js.bundle", label: `bundle ${moduleName}`, tool: `${context.compiler}:bundle-v2`, args: { ...options, capabilities: names },
    inputs: { ltir, ...Object.fromEntries(names.map((name) => [`${name}.mjs`, externs.get(name)?.[0]?.[1] ?? ""])) },
    run: async (inputs) => {
      await Promise.resolve();
      return emitJs(inputs, names, options);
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
  const { ltir = "", externs: required = "" } = await elaborate(context, sources, program);
  const root = rootOf(sources);
  if (!program) {return { ltir, artifact: undefined, executable: false };}
  const names: unknown = JSON.parse(await context.store.text(required));
  const externs = await externFiles(context, Array.isArray(names) ? names.map(String) : [], module, target.backend);
  if (target.backend === "js") {
    const { module: artifact, declarations } = await buildJs(context, ltir, { moduleName: module.name, target, externs, ending, root });
    return { ltir, artifact, ...declarations === undefined ? {} : { declarations }, executable: false };
  }
  return { ltir, artifact: await buildC(context, ltir, module.name, { target, profile, externs: [...externs.values()].flat(), ending, root }), executable: true };
};

export { type Built, type Context, type ExternSource, type Profile, buildModule };
