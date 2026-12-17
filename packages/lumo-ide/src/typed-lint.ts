// The typed rules' findings for each file of a module, kept in the cache under the module's key in the compiler's cache,
// Which names everything its elaboration reads, and the way its text is split into files. A module whose findings are
// Kept is not elaborated (tooling.typ, 증분 검사).
import type { Caches } from "#ide/cache.ts";
import type { Diagnostic } from "#ide/diagnostic.ts";
import type { ElaboratedModule } from "lumo-bootstrap/src/lumo/typing/elaborated.ts";
import type { ModuleText } from "#ide/module-text.ts";
import { Syntax } from "#ide/syntax.ts";
import { lintFile } from "#ide/lint.ts";

const kind = "lint.typed";

// Findings as kept: each with the index of its file in the module, not the file's path, so a copy elsewhere shares them.
type Kept = readonly (readonly [number, Omit<Diagnostic, "path">])[];

const isKept = (value: unknown): value is Kept => Array.isArray(value) && value.every((item) => Array.isArray(item) && typeof item[0] === "number");

const placed = (diagnostic: Readonly<Omit<Diagnostic, "path">>, path: string): Diagnostic => ({ ...diagnostic, path });

// A module: its key in the compiler's cache and its files.
interface Keyed { readonly key: string; readonly text: Readonly<ModuleText> }

const keyOf = (caches: Readonly<Caches>, { key, text }: Readonly<Keyed>): string => caches.lint.hash(JSON.stringify([key, text.parts.map((part) => part.text.length)]));

/**
 * The typed rules' findings in each file of a module, by path.
 * @param {ElaboratedModule} module - The module, elaborated.
 * @param {ModuleText} text - Its files.
 * @returns {ReadonlyMap<string, readonly Diagnostic[]>} The findings.
 */
const typedFindings = (module: Readonly<ElaboratedModule>, text: Readonly<ModuleText>): ReadonlyMap<string, readonly Diagnostic[]> => new Map(text.parts.map((part) => [part.path, lintFile({ path: part.path, syntax: new Syntax(part.text), typed: { module, text } }, "typed")]));

/**
 * The findings kept for a module under its key, if any.
 * @param {Caches} caches - Where they are kept.
 * @param {Keyed} module - The module's key in the compiler's cache and its files.
 * @returns {ReadonlyMap<string, readonly Diagnostic[]> | undefined} The findings by path.
 */
const keptFindings = (caches: Readonly<Caches>, module: Readonly<Keyed>): ReadonlyMap<string, readonly Diagnostic[]> | undefined => {
  const { text } = module;
  const found = caches.lint.get(kind, keyOf(caches, module));
  const kept: unknown = found === undefined ? undefined : JSON.parse(found);
  if (!isKept(kept)) { return undefined; }
  return new Map(text.parts.map((part, index) => [part.path, kept.filter(([at]) => at === index).map(([, diagnostic]) => placed(diagnostic, part.path))]));
};

/**
 * Keeps a module's findings under its key.
 * @param {Caches} caches - Where they are kept.
 * @param {Keyed} module - The module's key in the compiler's cache and its files.
 * @param {ReadonlyMap<string, readonly Diagnostic[]>} findings - The findings by path.
 */
const keepFindings = (caches: Readonly<Caches>, module: Readonly<Keyed>, findings: Readonly<ReadonlyMap<string, readonly Diagnostic[]>>): void => {
  const kept: Kept = module.text.parts.flatMap((part, index) => (findings.get(part.path) ?? []).map(({ path: _path, ...diagnostic }) => [index, diagnostic] as const));
  caches.lint.set(kind, keyOf(caches, module), JSON.stringify(kept));
};

export { keepFindings, keptFindings, typedFindings };
