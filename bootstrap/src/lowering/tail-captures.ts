import type { Capture, Comput, FunctionDeclaration, Type } from "#src/syntax.ts";
import { captureId, capturesOf, distinctCaptures, isScope, substituteCaptures } from "#src/types/equivalence.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { receivedValues } from "#src/typing/parameters.ts";
import { requirementVariables } from "#src/effects/variables.ts";

// The join a function's self tail calls jump to takes the function's parameters, which the function hands it from its
// Own, renamed `entries`. A parameter that names no captures holds its call scope, which the entry parameter names in
// The join; a self call may pass a value that holds more, as a mut parameter's map comes back holding cells from the
// Function's Alloc, so the join's parameter holds those too. The join lives inside the function, so it may hold any
// Capture the function sees: an entry parameter or a capability variable (ltir.typ, capture 집합).
interface JoinTypes {
  // The join's parameter types, as written in the function.
  readonly parameters: readonly Type[];
  // A type in the function's body, where a parameter's call scope stands for what the join's parameter holds.
  readonly widen: (type: Type) => Type;
}
type Call = Extract<Comput, { readonly kind: "call" }>;
type Declaration = Pick<FunctionDeclaration, "effects" | "parameters">;
type Sets = Readonly<ReadonlyMap<number, readonly Capture[]>>;
interface Scene { readonly aliases: Aliases; readonly entries: readonly string[] }

// Each parameter's call scope by number, beside the parameter whose scope it is: the first that holds it, as each
// Parameter opens its scope after the ones before it (parameters.ts).
const ownScopes = (aliases: Aliases, held: readonly Type[]): readonly (number | undefined)[] => held.map((type, index) => {
  const own = capturesOf(aliases, type).find((capture) => isScope(capture) && !held.slice(0, index).some((earlier) => capturesOf(aliases, earlier).some((other) => captureId(aliases, other) === captureId(aliases, capture))));
  return own === undefined ? undefined : captureId(aliases, own);
});

interface Growth { readonly aliases: Aliases; readonly calls: readonly Call[]; readonly scopes: readonly (number | undefined)[]; readonly visible: Readonly<ReadonlySet<number>> }

// What an argument holds under the sets; undefined when it holds a capture the function does not see, such as a local
// Scope's, which the call keeps its frame for.
const heldUnder = (sets: Sets, argument: Readonly<Call["arguments"][number]>, scene: Growth): readonly Capture[] | undefined => {
  const held = "type" in argument ? capturesOf(scene.aliases, substituteCaptures(scene.aliases, argument.type, sets)) : [];
  return held.every((capture) => scene.visible.has(captureId(scene.aliases, capture))) ? held : undefined;
};

// What the self calls' arguments hold in the places of the parameters that hold their call scopes, added to the sets;
// Undefined when one holds what the function does not see.
const grown = (sets: Sets, scene: Growth): Sets | undefined => {
  const next = new Map(sets);
  for (const argument of scene.calls.flatMap((call) => call.arguments.map((value, index) => ({ value, scope: scene.scopes.at(index) })))) {
    const held = argument.scope === undefined ? [] : heldUnder(sets, argument.value, scene);
    if (held === undefined) {return undefined;}
    if (argument.scope !== undefined) {next.set(argument.scope, distinctCaptures(scene.aliases, [...next.get(argument.scope) ?? [], ...held]));}
  }
  return next;
};

// The sets grown until no call passes more.
const settled = (sets: Sets, scene: Growth): Sets => {
  const next = grown(sets, scene);
  if (next === undefined || [...next].every(([scope, captures]: readonly [number, readonly Capture[]]) => captures.length === sets.get(scope)?.length)) {return sets;}
  return settled(next, scene);
};

/**
 * The join's types: each parameter that holds its call scope widened to what the self tail calls pass in its place,
 * until no call passes more.
 * @param {Declaration} declaration The function.
 * @param {readonly Call[]} calls Its self tail calls.
 * @param {Scene} scene The aliases types expand through, and the names of the function's parameters outside the join.
 * @returns {JoinTypes} The join's parameter types, and the rewrite of a type in the body.
 */
const joinTypes = (declaration: Declaration, calls: readonly Call[], scene: Scene): JoinTypes => {
  const { aliases, entries } = scene;
  const capabilities = requirementVariables(aliases, declaration.effects);
  const held = receivedValues(declaration.parameters, { aliases, values: new Map(), clauses: [], capabilities, globals: new Map() }).map(([, type]: readonly [string, Type]) => type);
  const scopes = ownScopes(aliases, held);
  const entryCaptures = entries.map((name, index): Capture => ({ kind: "variable", name, loc: declaration.parameters.at(index)?.loc ?? { line: 0, column: 0 } }));
  const visible = new Set([...capabilities.keys(), ...entryCaptures.map((capture) => captureId(aliases, capture))]);
  const start: Sets = new Map(scopes.flatMap((scope, index): [number, readonly Capture[]][] => scope === undefined ? [] : [[scope, [entryCaptures[index]]]]));
  const sets = settled(start, { aliases, calls, scopes, visible });
  const widen = (type: Type): Type => substituteCaptures(aliases, type, sets);
  return { parameters: held.map((type) => widen(type)), widen };
};

export { joinTypes };
export type { JoinTypes };
