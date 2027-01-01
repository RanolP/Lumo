// The typed rules' findings for each file of a module, a query keyed by the module's key in the compiler's queries, which
// Names everything its elaboration reads, and the way its text is split into files. A module whose findings are kept is
// Not elaborated (tooling.typ, 질의 목록).
import type { ElaboratedModule, ModuleText } from "liblumoc/typed";
import type { Diagnostic } from "#ide/diagnostic.ts";
import type { Queries } from "liblumoc";
import { computing } from "liblumoc";
import { lintFile } from "#ide/lint.ts";
import { syntaxOf } from "#ide/syntax.ts";

const kind = "lint.typed";

// Findings as kept: each with the index of its file in the module, not the file's path, so a copy elsewhere shares them.
type Kept = readonly (readonly [number, Omit<Diagnostic, "path">])[];

const isKept = (value: unknown): value is Kept => Array.isArray(value) && value.every((item) => Array.isArray(item) && typeof item[0] === "number");

const placed = (diagnostic: Readonly<Omit<Diagnostic, "path">>, path: string): Diagnostic => ({ ...diagnostic, path });

// A module: its key in the compiler's queries, its files, and its elaboration to force.
interface Observed { readonly key: string; readonly text: Readonly<ModuleText>; readonly elaborated: () => ElaboratedModule }

/**
 * The typed rules' findings in each file of a module, by path.
 * @param {ElaboratedModule} module - The module, elaborated.
 * @param {ModuleText} text - Its files.
 * @param {Queries} queries - The handler of the files' trees.
 * @returns {ReadonlyMap<string, readonly Diagnostic[]>} The findings.
 */
const typedFindings = (module: Readonly<ElaboratedModule>, text: Readonly<ModuleText>, queries: Queries = computing): ReadonlyMap<string, readonly Diagnostic[]> => new Map(text.parts.map((part) => [part.file, lintFile({ path: part.file, syntax: syntaxOf(part.text, queries), typed: { module, text } }, "typed")]));

/**
 * The typed rules' findings in each file of a module, by path: a query.
 * @param {Queries} queries - The handler.
 * @param {Observed} module - The module's key, its files and its elaboration.
 * @returns {ReadonlyMap<string, readonly Diagnostic[]>} The findings.
 */
const findingsOf = (queries: Queries, { key, text, elaborated }: Readonly<Observed>): ReadonlyMap<string, readonly Diagnostic[]> => {
  const kept = queries.run({
    kind, key: JSON.stringify([key, text.parts.map((part) => part.text.length)]), encode: (value) => JSON.stringify(value),
    decode: (found) => { const value: unknown = JSON.parse(found); return isKept(value) ? value : undefined; },
    compute: (): Kept => { const findings = typedFindings(elaborated(), text, queries); return text.parts.flatMap((part, index) => (findings.get(part.file) ?? []).map(({ path: _path, ...diagnostic }) => [index, diagnostic] as const)); },
  });
  return new Map(text.parts.map((part, index) => [part.file, kept.filter(([at]) => at === index).map(([, diagnostic]) => placed(diagnostic, part.file))]));
};

export { findingsOf, typedFindings };
