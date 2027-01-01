import type { Diagnostic, Module, Options, Program } from "#src/liblumoc/types.ts";
import { diagnosed, textsOf } from "#src/liblumoc/diagnosed.ts";
import { assembled } from "#src/liblumoc/program.ts";
import { testMain } from "#src/test-main.ts";

// The file that holds the main made for a program's tests.
const testFile = "(the main of lumo test)";

/**
 * A program whose main runs the #[test] fns of its root module, as one more file of that module.
 * @param {Program} program - The program, whose root module declares no main.
 * @param {Options} options - The handler of the compiler's queries.
 * @returns {object} The program; undefined when something is wrong with its tests, and with no diagnostic when it has none.
 */
export const withTests = (program: Program, { queries }: Options): { readonly diagnostics: readonly Diagnostic[]; readonly program: Program | undefined } => {
  assembled(program);
  const { root, modules } = program;
  const texts = textsOf(modules.filter(({ name }) => name === root));
  const { diagnostics, value: main } = diagnosed(texts, root, () => testMain(texts.get(root)?.text ?? "", queries));
  if (main === undefined) { return { diagnostics, program: undefined }; }
  const tested = ({ files, ...module }: Module): Module => ({ ...module, files: module.name === root ? [...files, { name: testFile, text: main }] : files });
  return { diagnostics, program: { root, modules: modules.map((module) => tested(module)) } };
};
