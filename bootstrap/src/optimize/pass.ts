import type { CostFunction, Slot } from "#src/egraph/egraph.ts";
import { Encoder, effectKey, effectsScope, emptyScope, rootSlot } from "#src/optimize/encode.ts";
import type { Encoding, Scope } from "#src/optimize/encode.ts";
import { Decoder } from "#src/optimize/decode.ts";
import { EGraph } from "#src/egraph/egraph.ts";
import type { FunctionDeclaration } from "#src/syntax.ts";
import type { OptNode } from "#src/optimize/language.ts";
import type { Rewrite } from "#src/egraph/rewrite.ts";
import type { RunnerLimits } from "#src/egraph/runner.ts";
import { isValue } from "#src/syntax.ts";
import { language } from "#src/optimize/language.ts";
import { run } from "#src/egraph/runner.ts";

// One e-graph pass over a function's body: the rules run within the limits, then the cheapest body is extracted.
interface Pass {
  readonly rules: readonly Rewrite<OptNode>[];
  readonly limits: RunnerLimits;
  readonly cost: CostFunction<OptNode>;
  // The program's signatures, which make every capability a call or perform hands a slot.
  readonly encoding: Encoding;
}

// The body's scope: each parameter and effect a free slot, with the name it decodes to. Every effect is a variable of
// The body, a named one by its name, an unnamed one by its written form, and the unnamed ones are its effect set.
const rootScope = (declaration: Readonly<FunctionDeclaration>): { readonly scope: Scope; readonly free: ReadonlyMap<Slot, string> } => {
  const free = new Map<Slot, string>();
  const bind = (namespace: "value" | "capability", name: string): Slot => {
    const slot = rootSlot(namespace, name);
    free.set(slot, name);
    return slot;
  };
  const effects = declaration.effects.map((effect) => [effect, bind("capability", effectKey(effect))] as const);
  const value = new Map(declaration.parameters.map((parameter) => [parameter.name, bind("value", parameter.name)] as const));
  return { scope: effectsScope({ ...emptyScope, value }, effects), free };
};

const rewriteFunction = (declaration: FunctionDeclaration, pass: Readonly<Pass>, reserved: Readonly<ReadonlySet<string>>): FunctionDeclaration => {
  const graph = new EGraph(language);
  const { scope, free } = rootScope(declaration);
  const root = new Encoder(graph, pass.encoding).term(declaration.body, scope);
  run(graph, pass.rules, pass.limits);
  const body = new Decoder(free, { reserved, implicit: scope.implicit }).term(graph.extract(root, pass.cost));
  if (isValue(body)) { throw new Error(`internal error: the optimized body of ${declaration.name} is a value`); }
  return { ...declaration, body };
};

export { rewriteFunction };
export type { Pass };
