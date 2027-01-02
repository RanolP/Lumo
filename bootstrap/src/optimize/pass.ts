import type { CapabilityInstance, FunctionDeclaration } from "#src/syntax.ts";
import type { CostFunction, Slot } from "#src/egraph/egraph.ts";
import { EGraph, freshSlot } from "#src/egraph/egraph.ts";
import { Encoder, effectsScope, emptyScope } from "#src/optimize/encode.ts";
import type { Encoding, Scope } from "#src/optimize/encode.ts";
import type { RunReport, RunnerLimits } from "#src/egraph/runner.ts";
import { Decoder } from "#src/optimize/decode.ts";
import type { OptNode } from "#src/optimize/language.ts";
import type { Reserved } from "#src/optimize/decode.ts";
import type { Rewrite } from "#src/egraph/rewrite.ts";
import { effectInstance } from "#src/effects/arguments.ts";
import { isValue } from "#src/syntax.ts";
import { language } from "#src/optimize/language.ts";
import { namedInstance } from "#src/effects/variables.ts";
import { run } from "#src/egraph/runner.ts";

// One e-graph pass over a function's body: the rules run within the limits, then the cheapest body is extracted.
interface Pass {
  readonly rules: readonly Rewrite<OptNode>[];
  readonly limits: RunnerLimits;
  readonly cost: CostFunction<OptNode>;
  // The program's signatures, which make every capability a call or perform hands a slot.
  readonly encoding: Encoding;
  // Where the run's report goes (query.ts, Queries.report).
  readonly report: (run: RunReport) => void;
}

// The body's scope: each parameter and effect a free slot, with the variable it decodes to. Every effect is a variable
// Of the body, a named one by its name, an unnamed one by its instance, and the unnamed ones fill left-out slots.
const rootScope = (declaration: Readonly<FunctionDeclaration>): { readonly scope: Scope; readonly free: ReadonlyMap<Slot, CapabilityInstance> } => {
  const free = new Map<Slot, CapabilityInstance>();
  const bind = (variable: CapabilityInstance): Slot => {
    const slot = freshSlot();
    free.set(slot, variable);
    return slot;
  };
  const effects = declaration.effects.map((effect) => [effect, bind(effect.name === undefined ? effectInstance(effect) : namedInstance(effect.name))] as const);
  const value = new Map(declaration.parameters.map((parameter) => [parameter.name, bind(namedInstance(parameter.name))] as const));
  return { scope: effectsScope({ ...emptyScope, value }, effects), free };
};

const rewriteFunction = (declaration: FunctionDeclaration, pass: Readonly<Pass>, reserved: Reserved): FunctionDeclaration => {
  const graph = new EGraph(language);
  const { scope, free } = rootScope(declaration);
  const root = new Encoder(graph, pass.encoding).term(declaration.body, scope);
  pass.report(run(graph, pass.rules, pass.limits));
  const body = new Decoder(free, { reserved, implicit: scope.implicit }).term(graph.extract(root, pass.cost));
  if (isValue(body)) { throw new Error(`internal error: the optimized body of ${declaration.name} is a value`); }
  return { ...declaration, body };
};

export { rewriteFunction };
export type { Pass };
