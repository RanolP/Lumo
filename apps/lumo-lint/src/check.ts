// Type checks a file's package the way vesta elaborates it, and keeps what the type-aware lint rules read: each module's
// Elaborated form and joined text. The compiler stops at its first error, which becomes one diagnostic (tooling.typ, 진단).
import type { ModuleEntry, Project, Sources } from "#lint/project.ts";
import { ModuleError, linkLmir } from "lumo-bootstrap/src/link.ts";
import type { Diagnostic } from "#lint/diagnostic.ts";
import type { ElaboratedModule } from "lumo-bootstrap/src/lumo/typing/elaborated.ts";
import type { ModuleSource } from "lumo-bootstrap/src/link.ts";
import { ModuleText } from "#lint/module-text.ts";
import { checkLmir } from "lumo-bootstrap/src/typing/program.ts";

interface Checked {
  readonly diagnostics: readonly Diagnostic[];
  // The elaborated modules of the file's own package, by module name, and every linked module's joined text.
  readonly elaborated: Readonly<ReadonlyMap<string, Readonly<ElaboratedModule>>>;
  readonly texts: Readonly<ReadonlyMap<string, Readonly<ModuleText>>>;
}
interface Loc { readonly line: number; readonly column: number }
// What linking needs: each module's entry and joined text, and the module the file is in.
interface Linked { readonly entries: readonly ModuleEntry[]; readonly texts: Readonly<ReadonlyMap<string, Readonly<ModuleText>>>; readonly root: string; readonly own: Readonly<ReadonlySet<string>> }

const isLoc = (value: unknown): value is Loc => typeof value === "object" && value !== null && "line" in value && "column" in value && typeof value.line === "number" && typeof value.column === "number";

// Where a compiler error is: its loc when it has one, else the start of its module.
const locOf = (error: unknown): Loc => {
  const cause = error instanceof ModuleError ? error.cause : error;
  const loc: unknown = typeof cause === "object" && cause !== null && "loc" in cause ? cause.loc : undefined;
  return isLoc(loc) ? loc : { line: 1, column: 1 };
};

// The message without the `line:column: ` the compiler's errors start with, which the range already says.
const bare = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/^\d+:\d+: /u, "");

// The diagnostic for a compiler error, in the file its loc points into.
const diagnosticOf = (error: unknown, linked: Readonly<Linked>): readonly Diagnostic[] => {
  const place = linked.texts.get(error instanceof ModuleError ? error.module : linked.root)?.place(locOf(error));
  return place === undefined ? [] : [{ ...place, severity: "error", message: bare(error), source: "lumo" }];
};

const notesOf = (project: Readonly<Project>, file: string): readonly Diagnostic[] => project.notes.map((note) => ({ path: file, range: { start: 0, end: 0 }, severity: "info", message: note, source: "lumo" }));

const moduleText = async (sources: Readonly<Sources>, entry: Readonly<ModuleEntry>): Promise<ModuleText> => {
  const files = await Promise.all(entry.files.map(async (file) => ({ path: file, text: await sources.text(file) })));
  return new ModuleText(entry.name, files);
};

// The modules to link for a file of project, its package's, its dependencies' and the libraries', each once.
const linkedOf = async (sources: Readonly<Sources>, project: Readonly<Project>, root: string): Promise<Linked> => {
  const libraries = await sources.libraries();
  const entries = [...new Map([...project.modules, ...libraries.filter((library) => library.package !== project.package)].map((entry) => [entry.name, entry])).values()];
  const texts = await Promise.all(entries.map(async (entry) => {
    const text = await moduleText(sources, entry);
    return text;
  }));
  const own = new Set(project.modules.filter((entry) => entry.package === project.package).map((entry) => entry.name));
  return { entries, texts: new Map(texts.map((text: Readonly<ModuleText>) => [text.name, text])), root, own };
};

const moduleSources = (linked: Readonly<Linked>): readonly ModuleSource[] => linked.entries.map((entry) => ({ name: entry.name, source: linked.texts.get(entry.name)?.text ?? "", package: entry.package, scope: entry.scope ?? {} }));

const link = (linked: Readonly<Linked>): Checked => {
  const elaborated = new Map<string, Readonly<ElaboratedModule>>();
  const observe = (name: string, module: Readonly<ElaboratedModule>): void => { if (linked.own.has(name)) { elaborated.set(name, module); } };
  try {
    checkLmir(linkLmir(moduleSources(linked), linked.root, { observe }));
    return { diagnostics: [], elaborated, texts: linked.texts };
  } catch (error) {
    return { diagnostics: diagnosticOf(error, linked), elaborated, texts: linked.texts };
  }
};

/**
 * Elaborates and checks the package of a file, core and std linked as vesta links them.
 * @param {Sources} sources - Where files are read from, open documents first.
 * @param {string} file - An absolute path of a .lumo file.
 * @returns {Promise<Checked>} The diagnostics, and the elaborated modules of the file's package.
 */
const checkFile = async (sources: Readonly<Sources>, file: string): Promise<Checked> => {
  const project = await sources.projectOf(file);
  const module = project.modules.find((entry) => entry.files.includes(file));
  if (module === undefined || project.notes.length > 0) { return { diagnostics: notesOf(project, file), elaborated: new Map(), texts: new Map() }; }
  return link(await linkedOf(sources, project, module.name));
};

export { checkFile };
export type { Checked };
