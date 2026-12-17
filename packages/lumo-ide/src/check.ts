// Type checks a file's package the way vesta elaborates it, and runs the typed lint rules on each module of the package as
// It is elaborated, then lets the elaboration go. The compiler stops at its first error, which becomes one diagnostic
// (tooling.typ, 진단). With caches, the compiler's queries and the typed rules' are kept in the machine's store (tooling.typ,
// 질의와 효과).
import type { ModuleEntry, Project, Sources } from "#ide/project.ts";
import { ModuleError, linkLmir } from "lumo-bootstrap/src/link.ts";
import type { Caches } from "#ide/cache.ts";
import type { Diagnostic } from "#ide/diagnostic.ts";
import type { ElaboratedModule } from "lumo-bootstrap/src/lumo/typing/elaborated.ts";
import type { LinkOptions } from "lumo-bootstrap/src/lumo/config.ts";
import type { ModuleSource } from "lumo-bootstrap/src/link.ts";
import { ModuleText } from "#ide/module-text.ts";
import { computing } from "lumo-bootstrap/src/query.ts";
import { findingsOf } from "#ide/typed-lint.ts";
import { validateLmir } from "lumo-bootstrap/src/typing/program.ts";

interface Checked {
  readonly diagnostics: readonly Diagnostic[];
  // The typed rules' findings in each file of the package's modules that elaborated, by path, and every linked module's
  // Joined text.
  readonly typed: Readonly<ReadonlyMap<string, readonly Diagnostic[]>>;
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

// What the link tells the typed rules: the findings of each own module, a query under the module's key.
const typedFindingsOf = (linked: Readonly<Linked>, caches: Readonly<Caches> | undefined): { readonly typed: ReadonlyMap<string, readonly Diagnostic[]>; readonly observe: NonNullable<LinkOptions["observe"]> } => {
  const typed = new Map<string, readonly Diagnostic[]>();
  const observe = (name: string, key: string, elaborated: () => ElaboratedModule): void => {
    const text = linked.own.has(name) ? linked.texts.get(name) : undefined;
    if (text === undefined) { return; }
    for (const [path, found] of findingsOf(caches?.lint ?? computing, { key, text, elaborated })) { typed.set(path, found); }
  };
  return { typed, observe };
};

const link = (linked: Readonly<Linked>, caches: Readonly<Caches> | undefined): Checked => {
  const { typed, observe } = typedFindingsOf(linked, caches);
  const queries = caches?.compile;
  try {
    validateLmir(linkLmir(moduleSources(linked), linked.root, { observe, ...queries === undefined ? {} : { queries } }), queries);
    return { diagnostics: [], typed, texts: linked.texts };
  } catch (error) {
    return { diagnostics: diagnosticOf(error, linked), typed, texts: linked.texts };
  }
};

/**
 * Elaborates and checks the package of a file, core and std linked as vesta links them.
 * @param {Sources} sources - Where files are read from, open documents first.
 * @param {string} file - An absolute path of a .lumo file.
 * @param {Caches} caches - The machine's caches, if the caller opened them.
 * @returns {Promise<Checked>} The diagnostics, and the typed rules' findings in the files of the package.
 */
const checkFile = async (sources: Readonly<Sources>, file: string, caches?: Readonly<Caches>): Promise<Checked> => {
  const project = await sources.projectOf(file);
  const module = project.modules.find((entry) => entry.files.includes(file));
  if (module === undefined || project.notes.length > 0) { return { diagnostics: notesOf(project, file), typed: new Map(), texts: new Map() }; }
  return link(await linkedOf(sources, project, module.name), caches);
};

export { checkFile };
export type { Checked };
