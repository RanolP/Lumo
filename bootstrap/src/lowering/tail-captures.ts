import type { Capture, Comput, FunctionDeclaration, Type, Value } from "#src/syntax.ts";
import { captureId, distinctCaptures, normalize } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { capturesOf } from "#src/types/equivalence.ts";
import { substitute } from "#src/types/substitute.ts";
import { variableCapture } from "#src/syntax.ts";

// The capture set each of a function's capture variables takes in the join its self tail calls jump to. A self call
// May pass a value that captures more than the parameter's variable, as a mut parameter's map comes back holding cells
// From the function's Alloc; the join lives inside the function, so its parameter may hold any capture the function
// Sees: its capture variables and its effects' capability variables (ltir.typ, capture 집합).
interface CaptureSet { readonly kind: "captureSet"; readonly captures: readonly Capture[] }
type CaptureSets = Readonly<ReadonlyMap<string, CaptureSet>>;
type Call = Extract<Comput, { readonly kind: "call" }>;
type Declaration = Pick<FunctionDeclaration, "typeParameters" | "effects" | "parameters">;

// What a value holds at its top, which a capture variable in its parameter's place takes, as a call infers it.
const heldCaptures = (aliases: Aliases, type: Type): readonly Capture[] => {
  const normal = normalize(aliases, type);
  return distinctCaptures(aliases, "captures" in normal && normal.captures !== undefined ? normal.captures : capturesOf(aliases, normal));
};

// The capture variable a capture names, if it names one of these.
const variableNamed = (capture: Capture, variables: readonly string[]): string | undefined => capture.kind === "variable" && capture.args === undefined && variables.includes(capture.name) ? capture.name : undefined;

// The captures a capture stands for under the sets: a capture variable's set, or itself.
const widened = (capture: Capture, sets: CaptureSets): readonly Capture[] => (capture.kind === "variable" && capture.args === undefined ? sets.get(capture.name)?.captures : undefined) ?? [capture];

// The capture variable a parameter's type names alone at its top, as Lumo gives each parameter that holds a cell one.
const variableOf = (aliases: Aliases, type: Type, variables: readonly string[]): string | undefined => {
  const normal = normalize(aliases, type);
  const captures = "captures" in normal && normal.captures !== undefined ? distinctCaptures(aliases, normal.captures) : [];
  const only = captures.at(0);
  return captures.length === 1 && only !== undefined ? variableNamed(only, variables) : undefined;
};

// Each capture variable with the captures the self calls' arguments give it, under the sets found so far.
interface Given { readonly variable: string; readonly captures: readonly Capture[] }
const given = (declaration: Declaration, calls: readonly Call[], aliases: Aliases): readonly Given[] => {
  const variables = declaration.typeParameters.filter((parameter) => parameter.kindAnnotation === "capture").map(({ name }) => name);
  return calls.flatMap((call) => call.arguments.flatMap((argument: Value, index): Given[] => {
    const parameter = declaration.parameters.at(index);
    const variable = parameter && variableOf(aliases, parameter.type, variables);
    return variable === undefined || !("type" in argument) ? [] : [{ variable, captures: heldCaptures(aliases, argument.type) }];
  }));
};

const grow = (aliases: Aliases, sets: CaptureSets, found: readonly Given[]): CaptureSets => new Map([...sets].map(([variable, set]: readonly [string, CaptureSet]) => {
  const added = found.filter((item) => item.variable === variable).flatMap((item) => item.captures.flatMap((capture) => widened(capture, sets)));
  return [variable, { kind: "captureSet", captures: distinctCaptures(aliases, [...set.captures, ...added]) }] as const;
}));

/**
 * The capture sets the join's parameters take: each capture variable widened to what the self tail calls pass in its
 * place, until no call passes more. A capture the function does not see, such as a call scope's, widens nothing, and
 * the call keeps its frame.
 * @param {Declaration} declaration The function.
 * @param {readonly Call[]} calls Its self tail calls.
 * @param {Aliases} aliases The aliases types expand through.
 * @returns {CaptureSets} The sets, by capture variable.
 */
const joinCaptures = (declaration: Declaration, calls: readonly Call[], aliases: Aliases): CaptureSets => {
  const found = given(declaration, calls, aliases);
  // The function's capture variables, and the variables its requirements bind: a named one its name, an unnamed one its
  // Instance; a capture names each by its number.
  const visible = new Set([...declaration.typeParameters.map(({ name, loc }) => captureId(aliases, { kind: "variable", name, loc })), ...declaration.effects.map((effect) => captureId(aliases, effect.name === undefined ? variableCapture(effect) : { kind: "variable", name: effect.name, loc: effect.loc }))]);
  if (found.some((item) => item.captures.some((capture) => !visible.has(captureId(aliases, capture))))) {return new Map();}
  const start: CaptureSets = new Map(found.map(({ variable }) => [variable, { kind: "captureSet", captures: [{ kind: "variable", name: variable, loc: declaration.parameters.at(0)?.loc ?? { line: 0, column: 0 } }] }]));
  const settle = (sets: CaptureSets): CaptureSets => {
    const next = grow(aliases, sets, found);
    return [...next].every(([variable, set]: readonly [string, CaptureSet]) => set.captures.length === sets.get(variable)?.captures.length) ? sets : settle(next);
  };
  return settle(start);
};

// A type with the join's capture sets in place of the capture variables.
const widen = (type: Type, sets: CaptureSets): Type => sets.size === 0 ? type : substitute(type, sets);

// The join's body is the function's at those sets, so every capture set written in it widens too, as in its type
// Assertions. Capture variables appear only in capture sets, and Lumo gives a local closure's capture variables names
// No outer one has, so none of them is shadowed. Widens the capture sets of a copy in place.
const widenSets = (node: unknown, sets: CaptureSets, aliases: Aliases): void => {
  if (Array.isArray(node)) {
    for (const item of node) {widenSets(item, sets, aliases);}
    return;
  }
  if (typeof node !== "object" || node === null) {return;}
  for (const [key, value] of Object.entries(node)) {
    if (key === "captures" && Array.isArray(value)) {Object.assign(node, { captures: distinctCaptures(aliases, (value as readonly Capture[]).flatMap((capture) => widened(capture, sets))) });}
    else {widenSets(value, sets, aliases);}
  }
};
const widenBody = (body: Comput, sets: CaptureSets, aliases: Aliases): Comput => {
  if (sets.size === 0) {return body;}
  const copy = structuredClone(body);
  widenSets(copy, sets, aliases);
  return copy;
};

export { joinCaptures, widen, widenBody };
export type { CaptureSets };
