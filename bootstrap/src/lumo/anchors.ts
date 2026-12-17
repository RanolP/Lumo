// Anchored locs at the edges of the compiler (tooling.typ, 위치). A module's LMIR names its module in every anchor, so a
// Loc stays exact when the optimizer moves code into a function of another module; and an error leaves the compiler with
// The line counted from its module's first line, in the module it is in.
import type { Loc } from "#src/syntax.ts";
import { LtirTypeError } from "#src/diagnostic.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import { ModuleError } from "#src/module-error.ts";
import { anchorsOf } from "#src/lumo/chunks.ts";

// The text of each linked module, by name.
type SourceOf = Readonly<ReadonlyMap<string, string>>;

const locKeys: ReadonlySet<string> = new Set(["line", "column", "anchor"]);

const isLoc = (value: Readonly<object>): value is Loc => "line" in value && "column" in value && typeof value.line === "number" && typeof value.column === "number" && Object.keys(value).every((key) => locKeys.has(key));

// The value with each loc in it replaced.
const mapLocs = (value: unknown, change: (loc: Readonly<Loc>) => Loc): unknown => {
  if (Array.isArray(value)) { return value.map((item: unknown) => mapLocs(item, change)); }
  if (typeof value !== "object" || value === null) { return value; }
  if (isLoc(value)) { return change(value); }
  return Object.fromEntries(Object.entries(value).map(([key, item]: readonly [string, unknown]) => [key, mapLocs(item, change)]));
};

/**
 * A module's LMIR with its module named in every loc's anchor.
 * @param {Value} value - The module's LMIR declarations.
 * @param {string} module - The module.
 * @returns {Value} The same declarations, their locs anchored in the module.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the walk changes only locs, so the value keeps its type
const inModuleLocs = <Value>(value: Value, module: string): Value =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the walk changes only locs, so the value keeps its type
  mapLocs(value, (loc) => ({ ...loc, anchor: `${module} ${loc.anchor ?? ""}` })) as Value;

/**
 * A loc of one module with its line counted from the module's first line.
 * @param {Loc} loc - The loc, anchored to one of the module's declarations or not.
 * @param {string} source - The module's text.
 * @returns {Loc} The loc without an anchor.
 */
const absolute = (loc: Readonly<Loc>, source: string): Loc => {
  const start = loc.anchor === undefined || loc.anchor === "" ? 1 : anchorsOf(source).get(loc.anchor) ?? 1;
  return { line: start + loc.line - 1, column: loc.column };
};

/**
 * A module's syntax tree, or anything with its locs, with every line counted from the module's first line.
 * @param {Value} value - What holds the locs, of one module.
 * @param {string} source - The module's text.
 * @returns {Value} The same value, its locs without anchors.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the walk changes only locs, so the value keeps its type
const absoluteLocs = <Value>(value: Value, source: string): Value =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the walk changes only locs, so the value keeps its type
  mapLocs(value, (loc) => absolute(loc, source)) as Value;

/**
 * Where a loc is: its module, and its line counted from that module's first line.
 * @param {Loc} loc - The loc, anchored or not.
 * @param {string} module - The module it was met in, which an anchor without a module is in.
 * @param {SourceOf} sourceOf - Each module's text.
 * @returns {{ module: string, loc: Loc }} The module and the loc in it.
 */
const placed = (loc: Readonly<Loc>, module: string, sourceOf: SourceOf): { readonly module: string; readonly loc: Loc } => {
  const space = loc.anchor?.indexOf(" ") ?? -1;
  const owner = space === -1 ? module : loc.anchor?.slice(0, space) ?? module;
  const declaration = space === -1 ? loc.anchor : loc.anchor?.slice(space + 1);
  return { module: owner, loc: absolute({ ...loc, anchor: declaration }, sourceOf.get(owner) ?? "") };
};

const prefix = /^\d+:\d+: /u;

// The same error with its anchored loc changed, or undefined for an error without one.
const moved = (error: unknown, change: (loc: Readonly<Loc>) => Loc): Error | undefined => {
  if (!(error instanceof LtirTypeError || error instanceof LumoSyntaxError) || error.loc.anchor === undefined) { return undefined; }
  const message = error.message.replace(prefix, "");
  const loc = change(error.loc);
  return error instanceof LtirTypeError ? new LtirTypeError(loc, message) : new LumoSyntaxError(loc, message);
};

// The error a compiler error becomes at the edge: the same error at its place in its module.
const rendered = (error: unknown, module: string, sourceOf: SourceOf): unknown => {
  const inner: unknown = error instanceof ModuleError ? error.cause : error;
  const within = error instanceof ModuleError ? error.module : module;
  let owner = within;
  const found = moved(inner, (loc) => {
    const place = placed(loc, within, sourceOf);
    owner = place.module;
    return place.loc;
  });
  return found === undefined ? error : new ModuleError(owner, found);
};

/**
 * Runs a step on one module alone, giving an error it throws with an anchored loc at its line in the module.
 * @param {string} source - The module's text.
 * @param {() => Result} step - The step.
 * @returns {Result} What the step gives.
 */
const locating = <Result>(source: string, step: () => Result): Result => {
  try {
    return step();
  } catch (error) {
    throw moved(error, (loc) => absolute(loc, source)) ?? error;
  }
};

/**
 * Runs a step on a linked program, giving an error it throws with an anchored loc at its place in its module; an error
 * without one, which no module's text is blamed for, goes out as it is.
 * @param {SourceOf} sourceOf - Each module's text.
 * @param {() => Result} step - The step.
 * @returns {Result} What the step gives.
 */
const rendering = <Result>(sourceOf: SourceOf, step: () => Result): Result => {
  try {
    return step();
  } catch (error) {
    // The module goes unused: every anchor in a linked program names its module.
    throw rendered(error, "", sourceOf);
  }
};

/**
 * Runs a step of linking, giving any error it throws at its place in its module.
 * @param {string} module - The module the step works in.
 * @param {SourceOf} sourceOf - Each module's text.
 * @param {() => Result} step - The step.
 * @returns {Result} What the step gives.
 */
const placing = <Result>(module: string, sourceOf: SourceOf, step: () => Result): Result => {
  try {
    return step();
  } catch (error) {
    const found = rendered(error, module, sourceOf);
    throw found instanceof ModuleError ? found : new ModuleError(module, found);
  }
};

export { absolute, absoluteLocs, inModuleLocs, locating, placed, placing, rendering };
export { ModuleError } from "#src/module-error.ts";
export type { SourceOf };
