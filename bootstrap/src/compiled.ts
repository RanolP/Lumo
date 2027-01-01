import type { Diagnostic, Input, Ltir, Program, Queries, SourceFile } from "#src/liblumoc/index.ts";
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

// A file and the libraries every program links. Without a manifest, a file's module is its own package, named as the module is.
const programOf = async (root: string, source: SourceFile): Promise<Program> => {
  const libraries = await readLibraries();
  if (libraries.some(({ name }) => name === root)) { throw new Error(`${source.name}: a file named ${root} would be the module ${root}, which ships with Lumo`); }
  return { root, modules: [{ name: root, package: root, files: [source] }, ...libraries] };
};

const tested = (program: Program, file: string, queries: Queries): Program => {
  const { diagnostics, program: tests } = withTests(program, { queries });
  if (tests === undefined && diagnostics.length === 0) { throw new Error(`${file}: the file declares no #[test] fn`); }
  return got(diagnostics, tests);
};

const inputOf = async ({ command, dialect, file, root }: Request, queries: Queries): Promise<Input> => {
  const source = { name: file, text: await readFile(path.resolve(file), "utf8") };
  if (dialect !== "lumo") { return { dialect, file: source }; }
  const program = await programOf(root ?? path.basename(file, path.extname(file)), source);
  return command === "test" ? tested(program, file, queries) : program;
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
