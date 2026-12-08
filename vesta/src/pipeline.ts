import type { Engine, Hashes } from "#vesta/engine.ts";
import type { Zig } from "#vesta/toolchain.ts";
import type { Store } from "#vesta/store.ts";
import type { Target } from "#vesta/target.ts";
import { emit } from "../../bootstrap/src/target/javascript.ts";
import { emitC } from "../../bootstrap/src/target/c.ts";
import { ltirInterface } from "../../bootstrap/src/interface.ts";
import { exists } from "#vesta/store.ts";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { print } from "../../bootstrap/src/print.ts";
import { runZig } from "#vesta/toolchain.ts";
import { ModuleError, linkLumo } from "../../bootstrap/src/link.ts";
import { toLtir } from "../../bootstrap/src/compile.ts";

type Dialect = "ltir" | "lmir" | "lumo";
type Profile = "dev" | "release";

interface Context {
  readonly engine: Engine;
  readonly store: Store;
  readonly compiler: string;
  // Zig is looked up only when a C target is built.
  readonly zig: () => Promise<Zig>;
  readonly sandboxed: boolean;
  readonly runtime: { readonly source: string; readonly header: string };
}

interface Built { readonly ltir: string; readonly artifact: string | undefined; readonly executable: boolean }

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
interface Sources { readonly moduleName: string; readonly dialect: Dialect; readonly files: Files; readonly imports: readonly { readonly name: string; readonly files: Files }[] }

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
// A package module links with the modules it imports; a single file compiles alone in its own dialect.
const elaborate = async (context: Context, { moduleName, dialect, files, imports }: Sources): Promise<Hashes> => {
  const modules = [{ name: moduleName, files }, ...imports];
  const outputs = await context.engine.run({
    kind: "lumo.ltir", label: `ltir ${moduleName}`, tool: context.compiler,
    args: { dialect, moduleName, modules: modules.map((module) => ({ name: module.name, files: module.files.map(([name]) => name) })) },
    inputs: Object.fromEntries(modules.flatMap((module) => module.files)),
    run: async (inputs) => {
      await Promise.resolve();
      const joined = new Map(modules.map((module) => [module.name, concatenate(module.files.map(([name]) => [name, text(inputs, name)]))]));
      const locate = (module: string, error: unknown): string => joined.get(module)?.locate(error instanceof Error ? error.message : String(error)) ?? String(error);
      try {
        const program = imports.length === 0 && dialect !== "lumo" ? toLtir(joined.get(moduleName)?.text ?? "", dialect, { moduleName }) : linkLumo([...joined].map(([name, { text: source }]) => ({ name, source })), moduleName);
        return { ltir: print(program), interface: `${JSON.stringify(ltirInterface(program), undefined, 1)}\n` };
      } catch (error) {
        throw new Error(locate(error instanceof ModuleError ? error.module : moduleName, error), { cause: error });
      }
    },
  });
  return outputs;
};

const zigAction = async (context: Context, inputs: Hashes, command: { readonly label: string; readonly kind: string; readonly arguments: readonly string[]; readonly output: string }): Promise<string> => {
  const zig = await context.zig();
  const outputs = await context.engine.run({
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

const buildC = async (context: Context, ltir: string, moduleName: string, { target, profile }: { readonly target: Extract<Target, { readonly backend: "c" }>; readonly profile: Profile }): Promise<string> => {
  const { pointerWidth, triple } = target;
  const emitted = await context.engine.run({
    kind: "c.emit", label: `c ${moduleName} ${triple}`, tool: context.compiler, args: { pointerWidth }, inputs: { ltir },
    run: async (inputs) => {
      await Promise.resolve();
      return { c: emitC(toLtir(text(inputs, "ltir"), "ltir"), { pointerWidth }) };
    },
  });
  const compile = ["cc", "-target", triple, ...optimization[profile], "-c"];
  const [program, runtime] = await Promise.all([
    zigAction(context, { "main.c": emitted.c ?? "", "lumo.h": context.runtime.header }, { kind: "c.compile", label: `cc ${moduleName} ${triple}`, arguments: [...compile, "main.c", "-o", "main.o"], output: "main.o" }),
    zigAction(context, { "lumo.c": context.runtime.source, "lumo.h": context.runtime.header }, { kind: "c.compile", label: `cc runtime ${triple}`, arguments: [...compile, "lumo.c", "-o", "lumo.o"], output: "lumo.o" }),
  ]);
  return zigAction(context, { "main.o": program, "lumo.o": runtime }, { kind: "c.link", label: `link ${moduleName} ${triple}`, arguments: ["cc", "-target", triple, ...optimization[profile], "main.o", "lumo.o", "-o", "program"], output: "program" });
};

const buildJs = async (context: Context, ltir: string, moduleName: string, pointerWidth: 32 | 64): Promise<string> => {
  const outputs = await context.engine.run({
    kind: "js.emit", label: `js ${moduleName}`, tool: context.compiler, args: { pointerWidth }, inputs: { ltir },
    run: async (inputs) => {
      await Promise.resolve();
      return { module: emit(toLtir(text(inputs, "ltir"), "ltir"), { pointerWidth }) };
    },
  });
  return outputs.module ?? "";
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
 * @param {{ target: Target, profile: Profile, program: boolean }} options The target, the build profile, and whether to emit an artifact.
 * @returns {Promise<Built>} The LTIR hash, and the artifact hash when one was built.
 */
const buildModule = async (context: Context, module: { readonly name: string; readonly files: Files; readonly imports?: readonly { readonly name: string; readonly files: Files }[] }, { target, profile, program }: { readonly target: Target; readonly profile: Profile; readonly program: boolean }): Promise<Built> => {
  const [first = ["", ""]] = module.files;
  const store = async (files: Files): Promise<Files> => Promise.all(files.map(async ([name, file]): Promise<readonly [string, string]> => [name, await storeFile(context.store, file)]));
  const imports = await Promise.all((module.imports ?? []).map(async (imported) => ({ name: imported.name, files: await store(imported.files) })));
  const { ltir = "" } = await elaborate(context, { moduleName: module.name, dialect: dialectOf(first[1]), files: await store(module.files), imports });
  if (!program) {return { ltir, artifact: undefined, executable: false };}
  if (target.backend === "js") {return { ltir, artifact: await buildJs(context, ltir, module.name, target.pointerWidth), executable: false };}
  return { ltir, artifact: await buildC(context, ltir, module.name, { target, profile }), executable: true };
};

export { type Built, type Context, type Profile, buildModule };
