import type { Declaration } from "#src/lumo/syntax.ts";
import type { Queries } from "#src/query.ts";
import { parse as parseLumo } from "#src/lumo/parse.ts";

// Impls the compiler writes for number types: the text of each stands for every type, so it is parsed once however many
// Types there are.

// One impl of core's `cap`, whose text names the types it stands for by the names a Types gives.
interface Template { readonly cap: string; readonly text: string }
// The types that take the place of a template's: its Source and Target, and the unsigned integer Bits as wide as a float.
type Types = Readonly<{ Source: string; Target?: string; Bits?: string }>;
type Written = (types: Types) => readonly Declaration[];
// What writes the impls of templates, those of a cap the core at hand declares.
type Writing = (templates: readonly Template[]) => Written;

// The value with each name `by` has replaced.
const renamed = (value: unknown, by: Readonly<Record<string, string>>): unknown => {
  if (typeof value === "string") { return Object.hasOwn(by, value) ? by[value] : value; }
  if (Array.isArray(value)) { return value.map((item: unknown) => renamed(item, by)); }
  if (typeof value !== "object" || value === null) { return value; }
  return Object.fromEntries(Object.entries(value).map(([key, item]: readonly [string, unknown]) => [key, renamed(item, by)]));
};

const writing = (has: (cap: string) => boolean, queries: Queries | undefined): Writing => (templates) => {
  const { declarations } = parseLumo(templates.filter(({ cap }) => has(cap)).map(({ text }) => text).join("\n"), queries);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- renaming types leaves a declaration's shape as it was
  return (types) => declarations.map((declaration) => renamed(declaration, types) as Declaration);
};

export { writing };
export type { Template, Writing };
