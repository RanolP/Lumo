import type { Diagnostic, Input, Ltir, Module, Queries } from "#src/liblumoc/index.ts";
import { build, show, withTests } from "#src/liblumoc/index.ts";
import type { Request } from "#src/invocation.ts";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { readLibraries } from "#src/liblumoc/node.ts";

/**
 * What was asked of the library, or the end of the command with what is wrong with the program.
 * @param {readonly Diagnostic[]} diagnostics What is wrong.
 * @param {object | undefined} value What was asked, undefined when something is.
 * @returns {object} The value.
 */
const got = <Value>(diagnostics: readonly Diagnostic[], value: Value | undefined): Value => {
  if (value === undefined) { throw new Error(diagnostics.map((diagnostic) => show(diagnostic)).join("\n")); }
  return value;
};

const tested = (module: Module, file: string, queries: Queries): Module => {
  const { diagnostics, module: tests } = withTests(module, { queries });
  if (tests === undefined && diagnostics.length === 0) { throw new Error(`${file}: the file declares no #[test] fn`); }
  return got(diagnostics, tests);
};

const inputOf = async ({ command, dialect, file, root = path.basename(file, path.extname(file)) }: Request, queries: Queries): Promise<Input> => {
  const source = { name: file, text: await readFile(path.resolve(file), "utf8") };
  if (dialect !== "lumo") { return { dialect, file: source }; }
  const libraries = await readLibraries();
  if (libraries.some(({ name }) => name === root)) { throw new Error(`${file}: a file named ${root} would be the module ${root}, which ships with Lumo`); }
  // Without a manifest, a file's module is its own package, named as the module is.
  const module = { name: root, package: root, files: [source] };
  return { root, modules: [command === "test" ? tested(module, file, queries) : module, ...libraries] };
};

/**
 * Checks a request's file, linked with core and std, and lowers it.
 * @param {Request} request The command and its file.
 * @param {Queries} queries What handles the compiler's queries. Core and std are compiled once for all the programs one
 * Caller hands the same handler for.
 * @returns {Promise<Ltir>} The checked LTIR program; an error names its file and line.
 */
const compiled = async (request: Request, queries: Queries): Promise<Ltir> => {
  const { diagnostics, ltir } = build(await inputOf(request, queries), { queries });
  return got(diagnostics, ltir);
};

export { compiled, got };
