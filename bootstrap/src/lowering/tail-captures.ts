import type { Comput, FunctionDeclaration, Type, Value } from "#src/syntax.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { capturesOf } from "#src/types/equivalence.ts";
import { normalize } from "#src/types/normalize.ts";
import { substitute } from "#src/types/substitute.ts";

// The capture set each of a function's capture variables takes in the join its self tail calls jump to. A self call
// May pass a value that captures more than the parameter's variable, as a mut parameter's map comes back holding cells
// From the function's Alloc; the join lives inside the function, so its parameter may hold any capture the function
// Sees: its capture variables and its effects' capability variables (ltir.typ, capture 집합).
interface CaptureSet { readonly kind: "captureSet"; readonly captures: readonly string[] }
type CaptureSets = Readonly<ReadonlyMap<string, CaptureSet>>;
type Call = Extract<Comput, { readonly kind: "call" }>;
type Declaration = Pick<FunctionDeclaration, "typeParameters" | "effects" | "parameters">;

// What a value holds at its top, which a capture variable in its parameter's place takes, as a call infers it.
const heldCaptures = (aliases: Aliases, type: Type): readonly string[] => {
  const normal = normalize(aliases, type);
  return [...new Set("captures" in normal && normal.captures !== undefined ? normal.captures : capturesOf(aliases, normal))];
};

// The capture variable a parameter's type names alone at its top, as Lumo gives each parameter that holds a cell one.
const variableOf = (aliases: Aliases, type: Type, variables: readonly string[]): string | undefined => {
  const normal = normalize(aliases, type);
  const captures = "captures" in normal && normal.captures !== undefined ? [...new Set(normal.captures)] : [];
  const name = captures.at(0);
  return captures.length === 1 && name !== undefined && variables.includes(name) ? name : undefined;
};

// Each capture variable with the captures the self calls' arguments give it, under the sets found so far.
interface Given { readonly variable: string; readonly captures: readonly string[] }
const given = (declaration: Declaration, calls: readonly Call[], aliases: Aliases): readonly Given[] => {
  const variables = declaration.typeParameters.filter((parameter) => parameter.kindAnnotation === "capture").map(({ name }) => name);
  return calls.flatMap((call) => call.arguments.flatMap((argument: Value, index): Given[] => {
    const parameter = declaration.parameters.at(index);
    const variable = parameter && variableOf(aliases, parameter.type, variables);
    return variable === undefined || !("type" in argument) ? [] : [{ variable, captures: heldCaptures(aliases, argument.type) }];
  }));
};

const grow = (sets: CaptureSets, found: readonly Given[]): CaptureSets => new Map([...sets].map(([variable, set]: readonly [string, CaptureSet]) => {
  const added = found.filter((item) => item.variable === variable).flatMap((item) => item.captures.flatMap((name) => sets.get(name)?.captures ?? [name]));
  return [variable, { kind: "captureSet", captures: [...new Set([...set.captures, ...added])] }] as const;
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
  const visible = new Set([...declaration.typeParameters.map(({ name }) => name), ...declaration.effects.map((effect) => effect.name ?? effect.capability)]);
  if (found.some((item) => item.captures.some((name) => !visible.has(name)))) {return new Map();}
  const start: CaptureSets = new Map(found.map(({ variable }) => [variable, { kind: "captureSet", captures: [variable] }]));
  const settle = (sets: CaptureSets): CaptureSets => {
    const next = grow(sets, found);
    return [...next].every(([variable, set]: readonly [string, CaptureSet]) => set.captures.length === sets.get(variable)?.captures.length) ? sets : settle(next);
  };
  return settle(start);
};

// A type with the join's capture sets in place of the capture variables.
const widen = (type: Type, sets: CaptureSets): Type => sets.size === 0 ? type : substitute(type, sets);

// The join's body is the function's at those sets, so every capture set written in it widens too, as in its type
// Assertions. Capture variables appear only in capture sets, and Lumo gives a local closure's capture variables names
// No outer one has, so none of them is shadowed. Widens the capture sets of a copy in place.
const widenSets = (node: unknown, sets: CaptureSets): void => {
  if (Array.isArray(node)) {
    for (const item of node) {widenSets(item, sets);}
    return;
  }
  if (typeof node !== "object" || node === null) {return;}
  for (const [key, value] of Object.entries(node)) {
    if (key === "captures" && Array.isArray(value)) {Object.assign(node, { captures: [...new Set(value.flatMap((name: unknown): unknown[] => typeof name === "string" ? [...sets.get(name)?.captures ?? [name]] : [name]))] });}
    else {widenSets(value, sets);}
  }
};
const widenBody = (body: Comput, sets: CaptureSets): Comput => {
  if (sets.size === 0) {return body;}
  const copy = structuredClone(body);
  widenSets(copy, sets);
  return copy;
};

export { joinCaptures, widen, widenBody };
export type { CaptureSets };
