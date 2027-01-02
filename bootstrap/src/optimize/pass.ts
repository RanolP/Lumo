import type { CapabilityInstance, FunctionDeclaration } from "#src/syntax.ts";
import { EGraph, freshSlot } from "#src/egraph/egraph.ts";
import { Encoder, effectsScope, emptyScope } from "#src/optimize/encode.ts";
import type { Encoding, Scope } from "#src/optimize/encode.ts";
import type { NormalRule, NormalizeReport } from "#src/optimize/normalize.ts";
import { Decoder } from "#src/optimize/decode.ts";
import { Normalizer } from "#src/optimize/normalize.ts";
import type { Reserved } from "#src/optimize/decode.ts";
import type { Slot } from "#src/egraph/egraph.ts";
import { effectInstance } from "#src/effects/arguments.ts";
import { isValue } from "#src/syntax.ts";
import { language } from "#src/optimize/language.ts";
import { namedInstance } from "#src/effects/variables.ts";

// One normalization of a function's body (optimize/normalize.ts): the rules to a normal form, inlining within the
// Node limit.
interface Pass {
  readonly rules: readonly NormalRule[];
  readonly nodeLimit: number;
  // The program's signatures, which make every capability a call or perform hands a slot.
  readonly encoding: Encoding;
  // Where the normalization's report goes (query.ts, Queries.report).
  readonly report: (report: NormalizeReport) => void;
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
  const encoded = new Encoder(graph, pass.encoding).term(declaration.body, scope);
  const normalizer = new Normalizer(graph, pass.rules, pass.nodeLimit);
  const root = normalizer.normal(encoded);
  pass.report(normalizer.report());
  const body = new Decoder(free, { reserved, implicit: scope.implicit }).term(graph.extract(root));
  if (isValue(body)) { throw new Error(`internal error: the optimized body of ${declaration.name} is a value`); }
  return { ...declaration, body };
};

export { rewriteFunction };
export type { Pass };
