import type { Module, Options } from "#src/liblumoc/types.ts";
import { ModuleText } from "#src/liblumoc/module-text.ts";
import { diagnosed } from "#src/liblumoc/diagnosed.ts";
import { parse } from "#src/lumo/parse.ts";

/**
 * The paths a module imports, as written, for a tool that finds the modules of a program. A module that does not parse gives
 * none; checking it says why.
 * @param {Module} module - The module.
 * @param {Options} options - The handler of the compiler's queries.
 * @returns {readonly string[]} The paths.
 */
export const importsOf = ({ name, files }: Module, { queries }: Options): readonly string[] => {
  const { value } = diagnosed(new Map(), name, () => parse(new ModuleText(name, files).text, queries));
  return (value?.declarations ?? []).flatMap((declaration) => (declaration.kind === "importDeclaration" ? [declaration.path.join(".")] : []));
};
