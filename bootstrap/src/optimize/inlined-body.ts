import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import { Encoder, effectsScope, emptyScope } from "#src/optimize/encode.ts";
import type { Encoding, Scope } from "#src/optimize/encode.ts";
import type { FunctionDeclaration, Type } from "#src/syntax.ts";
import { nameId, writtenId } from "#src/effects/variables.ts";
import type { Graph } from "#src/optimize/rules/graph.ts";

interface Inlining {
  readonly encoding: Encoding;
  // A type of the callee at the call's type arguments.
  readonly mapType: (type: Readonly<Type>) => Type;
  // The slot the call hands each of the callee's effects, in their order, and those of the names its body may use.
  readonly handed: readonly Slot[];
  readonly value: Scope["value"];
}

/**
 * Encodes a function's body as a call of it runs it, with each effect the variable the call hands it.
 * @param {Graph} graph - The graph the body is added to.
 * @param {FunctionDeclaration} callee - The function called.
 * @param {Inlining} inlining - What the call gives it.
 * @returns {{ body: AppliedId; scope: Scope } | undefined} The body and the scope it is in, or undefined when the type
 * arguments make one instance of two effects that different variables fill, the callee's own or those of a call in its
 * body: an instance then no longer says which.
 */
export const inlinedBody = (graph: Graph, callee: Readonly<FunctionDeclaration>, { encoding, mapType, handed, value }: Inlining): { readonly body: AppliedId; readonly scope: Scope } | undefined => {
  const effects = callee.effects.map((effect) => effect.args === undefined ? effect : { ...effect, args: effect.args.map(mapType) });
  const filled = effects.flatMap((effect, index) => handed.slice(index, index + 1).map((slot) => [effect, slot] as const));
  const scope = effectsScope({ ...emptyScope, value }, filled);
  let merged = filled.some(([effect, slot]) => scope.capability.get(effect.name === undefined ? writtenId(effect) : nameId(effect.name)) !== slot);
  const body = new Encoder(graph, { ...encoding, mapType, opaque: (): void => { merged = true; } }).term(callee.body, scope);
  return merged ? undefined : { body, scope };
};
