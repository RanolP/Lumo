import { readFile, readdir } from "node:fs/promises";
import type { ModuleSource } from "#src/link.ts";
import { coreName } from "#src/link.ts";
import { fileURLToPath } from "node:url";
import path from "node:path";

// The libraries that ship with the toolchain, each under lib/<name>/src: core, which every program links, and std, which a
// Program links only the modules of that it imports.
const libraryDirectory = fileURLToPath(new URL("../../lib/", import.meta.url));
const standardName = "std";

// A module's files, in the path order that joins them into the module, and its package: the library it ships in.
interface CoreModule { readonly name: string; readonly package: string; readonly files: readonly string[] }

const libraryModules = async (library: string): Promise<readonly CoreModule[]> => {
  const directory = path.join(libraryDirectory, library, "src");
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const modules = new Map<string, readonly string[]>(library === coreName ? [[coreName, []]] : []);
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".lumo")) {
      const submodules = path.relative(directory, entry.parentPath).split(path.sep).filter((segment) => segment.startsWith("#")).map((segment) => segment.slice(1));
      const name = [library, ...submodules].join(".");
      modules.set(name, [...modules.get(name) ?? [], path.join(entry.parentPath, entry.name)]);
    }
  }
  return [...modules.keys()].toSorted().map((name) => ({ name, package: library, files: (modules.get(name) ?? []).toSorted() }));
};

/**
 * The modules of the libraries that ship with the toolchain. A folder whose name starts with `#` is a submodule, as
 * `#io` is core.io and `#fs` is std.fs; any other folder belongs to the module around it (lumo.typ, 모듈).
 * @returns {Promise<readonly CoreModule[]>} Each module's name and absolute paths of its .lumo files, core first.
 */
const coreModules = async (): Promise<readonly CoreModule[]> => {
  const modules = await Promise.all([libraryModules(coreName), libraryModules(standardName)]);
  return modules.flat();
};

const joinFiles = async (files: readonly string[]): Promise<string> => {
  const texts = await Promise.all(files.map(async (file) => {
    const text = await readFile(file, "utf8");
    return text;
  }));
  return texts.map((text) => text.endsWith("\n") ? text : `${text}\n`).join("");
};

/**
 * The source of every module of the libraries that ship with the toolchain, each module's files joined in path order.
 * @returns {Promise<readonly ModuleSource[]>} Each module's name, package and Lumo source, core first.
 */
const readCoreModules = async (): Promise<readonly ModuleSource[]> => {
  const modules = await coreModules();
  return Promise.all(modules.map(async (module) => ({ name: module.name, package: module.package, source: await joinFiles(module.files) })));
};

/**
 * The source of the module core, its files joined in path order.
 * @returns {Promise<string>} Core's Lumo source.
 */
const readCore = async (): Promise<string> => {
  const modules = await coreModules();
  return joinFiles(modules.find((module) => module.name === coreName)?.files ?? []);
};

export { coreModules, libraryDirectory, readCore, readCoreModules };
export type { CoreModule };
