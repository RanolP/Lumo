import type { Diagnostic, Module, Options } from "#src/liblumoc/types.ts";
import { diagnosed, textsOf } from "#src/liblumoc/diagnosed.ts";
import { testMain } from "#src/test-main.ts";

// The file that holds the main made for a module's tests.
const testFile = "(the main of lumo test)";

/**
 * A module with the main that runs its #[test] fns, as one more file, its last.
 * @param {Module} module - The module, which declares no main.
 * @param {Options} options - The handler of the compiler's queries.
 * @returns {object} The module; undefined when something is wrong with its tests, and with no diagnostic when it has none.
 */
export const withTests = (module: Module, { queries }: Options): { readonly diagnostics: readonly Diagnostic[]; readonly module: Module | undefined } => {
  const texts = textsOf([module]);
  const { diagnostics, value: text } = diagnosed(texts, module.name, () => testMain(texts.get(module.name)?.text ?? "", queries));
  return { diagnostics, module: text === undefined ? undefined : { ...module, files: [...module.files, { name: testFile, text }] } };
};
