// What liblumoc needs of a machine: the libraries that ship with the toolchain, read from disk, and the compiler's own sources.
import { coreModules, libraryDirectory } from "#src/core-files.ts";
import type { Module } from "#src/liblumoc/types.ts";
import path from "node:path";
import { readFile } from "node:fs/promises";

// A file's name in diagnostics: its library and its path under that library's src, as `core/text.lumo`.
const displayed = (file: string): string => path.relative(libraryDirectory, file).replace(`${path.sep}src${path.sep}`, "/").split(path.sep).join("/");

/**
 * Core and std as modules of a program, which every Lumo program links.
 * @returns {Promise<readonly Module[]>} The modules, core first.
 */
const readLibraries = async (): Promise<readonly Module[]> => {
  const modules = await coreModules();
  return Promise.all(modules.map(async ({ name, package: owner, files }) => ({ name, package: owner, files: await Promise.all(files.map(async (file) => ({ name: displayed(file), text: await readFile(file, "utf8") }))) })));
};

export { displayed as libraryFileName, readLibraries };
export { coreModules as libraryModules, libraryDirectory } from "#src/core-files.ts";
export type { CoreModule as LibraryModule } from "#src/core-files.ts";
