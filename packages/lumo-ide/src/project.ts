// The package a file belongs to, found the way vesta finds it, and read only when a file of it is first asked about
// (tooling.typ, 작업 공간). Open documents stand in for the files on disk.
import { access, readFile } from "node:fs/promises";
import { coreModules, libraryDirectory } from "lumo-bootstrap/src/core-files.ts";
import type { Dependency } from "vesta/src/package.ts";
import path from "node:path";
import { readPackage } from "vesta/src/package.ts";

interface ModuleEntry { readonly name: string; readonly package: string; readonly files: readonly string[]; readonly scope?: Readonly<Record<string, string>> }
// The modules a package links, its own and those of its path dependencies; core and std are added when linking. notes say
// What could not be read, such as a dependency fetched from git.
interface Project { readonly root: string; readonly package: string; readonly modules: readonly ModuleEntry[]; readonly notes: readonly string[] }
// Where the editor tools read files and packages from.
interface Sources {
  readonly text: (file: string) => Promise<string>;
  readonly libraries: () => Promise<readonly ModuleEntry[]>;
  readonly projectOf: (file: string) => Promise<Project>;
}

const manifestName = "vesta.toml";
// A .lumo file outside any package is a package of its own whose one module is main (tooling.typ, 작업 공간).
const looseName = "main";

const exists = async (file: string): Promise<boolean> => {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
};

// The nearest directory at or above directory that holds a vesta.toml.
const packageRoot = async (directory: string): Promise<string | undefined> => {
  if (await exists(path.join(directory, manifestName))) { return directory; }
  return path.dirname(directory) === directory ? undefined : packageRoot(path.dirname(directory));
};

const isInside = (directory: string, file: string): boolean => !path.relative(directory, file).startsWith("..");

const loose = (file: string, notes: readonly string[] = []): Project => ({ root: path.dirname(file), package: looseName, modules: [{ name: looseName, package: looseName, files: [file] }], notes });

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

type ReadProject = (root: string, file: string) => Promise<Project>;

// A path dependency's modules, read as a package of their own; a git dependency is not fetched (tooling.typ, 의존).
const readDependency = async (root: string, dependency: Readonly<Dependency>, read: ReadProject): Promise<Pick<Project, "modules" | "notes">> => {
  if (dependency.path === undefined) { return { modules: [], notes: [`dependency ${dependency.name} comes from git, which the editor tools do not fetch; types are not checked`] }; }
  const directory = path.resolve(root, dependency.path);
  const project = await read(directory, path.join(directory, manifestName));
  return project;
};

// A package's modules and those of its path dependencies, which read theirs in turn.
const readProject = async (root: string, file: string): Promise<Project> => {
  try {
    const found = await readPackage(root);
    const dependencies = await Promise.all(found.manifest.dependencies.map(async (dependency) => {
      const read = await readDependency(root, dependency, readProject);
      return read;
    }));
    const scope = Object.fromEntries(found.manifest.dependencies.flatMap((dependency) => (dependency.package === undefined ? [] : [[dependency.name, dependency.package]])));
    const own = found.modules.map((module) => ({ name: module.name, package: found.manifest.name, files: module.files, scope }));
    return { root, package: found.manifest.name, modules: [...own, ...dependencies.flatMap((read) => read.modules)], notes: dependencies.flatMap((read) => read.notes) };
  } catch (error) {
    return loose(file, [`${path.join(root, manifestName)}: ${message(error)}`]);
  }
};

class Workspace implements Sources {
  private readonly overlays = new Map<string, string>();
  private readonly projects = new Map<string, Promise<Project>>();
  private library: Promise<readonly ModuleEntry[]> | undefined = undefined;

  // The modules of the libraries that ship with the toolchain: core, which every program links, and std.
  public readonly libraries = async (): Promise<readonly ModuleEntry[]> => {
    this.library ??= coreModules();
    const modules = await this.library;
    return modules;
  };

  public readonly text = async (file: string): Promise<string> => {
    const open = this.overlays.get(file);
    return open ?? await readFile(file, "utf8");
  };

  public readonly projectOf = async (file: string): Promise<Project> => {
    if (isInside(libraryDirectory, file)) { return this.libraryProject(file); }
    const root = await packageRoot(path.dirname(file));
    const key = root ?? file;
    const known = this.projects.get(key) ?? (root === undefined ? Promise.resolve(loose(file)) : readProject(root, file));
    this.projects.set(key, known);
    const project = await known;
    return project;
  };

  public open(file: string, text: string): void { this.overlays.set(file, text); }

  public close(file: string): void { this.overlays.delete(file); }

  // Forgets every package read so far, as when a manifest or the set of files changes.
  public forget(): void { this.projects.clear(); }

  private async libraryProject(file: string): Promise<Project> {
    const modules = await this.libraries();
    const own = modules.find((module) => module.files.includes(file))?.package ?? "core";
    return { root: path.join(libraryDirectory, own), package: own, modules: modules.filter((module) => module.package === own), notes: [] };
  }
}

export { Workspace };
export type { ModuleEntry, Project, Sources };
