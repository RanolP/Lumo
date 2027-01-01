// Type checks a file's package the way vesta elaborates it, and runs the typed lint rules on each module of the package
// (tooling.typ, 진단), then lets the check go. With caches, the compiler's queries and the typed rules' are kept in the
// Machine's store (tooling.typ, 질의와 효과).
import type { CheckedModule, Module, Program } from "liblumoc";
import type { ModuleEntry, Project, Sources } from "#ide/project.ts";
import { check, computing } from "liblumoc";
import type { Caches } from "#ide/cache.ts";
import type { Diagnostic } from "#ide/diagnostic.ts";
import { findingsOf } from "#ide/typed-lint.ts";

interface Checked {
  readonly diagnostics: readonly Diagnostic[];
  // The typed rules' findings in each file of the package's modules that elaborated, by path.
  readonly typed: Readonly<ReadonlyMap<string, readonly Diagnostic[]>>;
}

// Where a diagnostic about no place in particular goes.
const top = { start: 0, end: 0 };

const notesOf = (project: Readonly<Project>, file: string): readonly Diagnostic[] => project.notes.map((note) => ({ path: file, range: top, severity: "info", message: note, source: "lumo" }));

const read = async (sources: Readonly<Sources>, { name, package: owner, scope = {}, files }: Readonly<ModuleEntry>): Promise<Module> => {
  const texts = await Promise.all(files.map(async (file) => ({ name: file, text: await sources.text(file) })));
  return { name, package: owner, scope, files: texts };
};

// The program a file of project is checked in: its package's modules, its dependencies' and the libraries', each once.
const programOf = async (sources: Readonly<Sources>, project: Readonly<Project>, root: string): Promise<Program> => {
  const libraries = await sources.libraries();
  const entries = [...new Map([...project.modules, ...libraries.filter((library) => library.package !== project.package)].map((entry) => [entry.name, entry])).values()];
  const modules = await Promise.all(entries.map(async (entry) => {
    const module = await read(sources, entry);
    return module;
  }));
  return { root, modules };
};

// The typed rules' findings in a module, or none when it does not elaborate, which the check has already said.
const findingsIn = (module: CheckedModule, caches: Readonly<Caches> | undefined, failed: boolean): readonly (readonly [string, readonly Diagnostic[]])[] => {
  try {
    return [...findingsOf(caches?.lint ?? computing, module)];
  } catch (error) {
    if (failed) { return []; }
    throw error;
  }
};

// Checks a program; own names the modules the typed rules run on. A diagnostic without a place goes to the top of file.
const checkProgram = (program: Program, own: readonly string[], { file, caches }: { readonly file: string; readonly caches: Readonly<Caches> | undefined }): Checked => {
  const { diagnostics, modules } = check(program, { queries: caches?.compile ?? computing });
  return {
    diagnostics: diagnostics.map(({ at, severity, message }) => ({ path: at?.file ?? file, range: at?.range ?? top, severity, message, source: "lumo" })),
    typed: new Map(own.flatMap((name) => modules.get(name) ?? []).flatMap((module) => findingsIn(module, caches, diagnostics.length > 0))),
  };
};

// What is thrown is no mistake of the program's, and a tool that lives on has to say so somewhere: at the top of the file.
const brokenIn = (file: string, error: unknown): Checked => {
  const message = `a bug in the Lumo compiler, not in this file: ${error instanceof Error ? error.message : String(error)}`;
  return { diagnostics: [{ path: file, range: top, severity: "error", message, source: "lumo" }], typed: new Map() };
};

/**
 * Checks the package of a file, core and std linked as vesta links them.
 * @param {Sources} sources - Where files are read from, open documents first.
 * @param {string} file - An absolute path of a .lumo file.
 * @param {Caches} caches - The machine's caches, if the caller opened them.
 * @returns {Promise<Checked>} The diagnostics, and the typed rules' findings in the files of the package.
 */
const checkFile = async (sources: Readonly<Sources>, file: string, caches?: Readonly<Caches>): Promise<Checked> => {
  const project = await sources.projectOf(file);
  const root = project.modules.find((entry) => entry.files.includes(file));
  if (root === undefined || project.notes.length > 0) { return { diagnostics: notesOf(project, file), typed: new Map() }; }
  const program = await programOf(sources, project, root.name);
  try {
    return checkProgram(program, project.modules.filter((entry) => entry.package === project.package).map(({ name }) => name), { file, caches });
  } catch (error) {
    return brokenIn(file, error);
  }
};

export { checkFile };
export type { Checked };
