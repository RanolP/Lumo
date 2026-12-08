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

interface Built { readonly ltir: string; readonly artifact: string; readonly executable: boolean }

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

// Lumo source to canonical LTIR and its interface. Only this action reads source text, so everything after it keys on LTIR.
const elaborate = async (context: Context, file: string, source: string): Promise<Hashes> => {
  const dialect = dialectOf(file);
  const moduleName = path.basename(file, path.extname(file));
  const outputs = await context.engine.run({
    kind: "lumo.ltir", label: `ltir ${moduleName}`, tool: context.compiler, args: { dialect, moduleName }, inputs: { source },
    run: async (inputs) => {
      await Promise.resolve();
      try {
        const program = toLtir(text(inputs, "source"), dialect, { moduleName });
        return { ltir: print(program), interface: `${JSON.stringify(ltirInterface(program), undefined, 1)}\n` };
      } catch (error) {
        throw new Error(`${file}:${error instanceof Error ? error.message : String(error)}`, { cause: error });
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

/**
 * Builds one source file for one target through the store and returns the LTIR and the artifact by hash.
 * @param {Context} context The engine, store and tools.
 * @param {string} file The source file.
 * @param {{ target: Target, profile: Profile }} options The target and build profile.
 * @returns {Promise<Built>} The LTIR hash, the artifact hash and whether the artifact is an executable.
 */
const buildFile = async (context: Context, file: string, { target, profile }: { readonly target: Target; readonly profile: Profile }): Promise<Built> => {
  // The stat hint usually gives the hash without reading the file; the file is read only when its blob is not stored yet.
  const known = await context.store.fileHash(file);
  const source = await exists(context.store.blobPath(known)) ? known : await context.store.put(await readFile(file));
  const moduleName = path.basename(file, path.extname(file));
  const { ltir = "" } = await elaborate(context, file, source);
  if (target.backend === "js") {return { ltir, artifact: await buildJs(context, ltir, moduleName, target.pointerWidth), executable: false };}
  return { ltir, artifact: await buildC(context, ltir, moduleName, { target, profile }), executable: true };
};

export { type Built, type Context, type Profile, buildFile };
