import type { CostFunction, Slot } from "#src/egraph/egraph.ts";
import { Encoder, rootSlot } from "#src/optimize/encode.ts";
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
}

const rewriteFunction = (declaration: FunctionDeclaration, pass: Readonly<Pass>, reserved: Readonly<ReadonlySet<string>>): FunctionDeclaration => {
  const graph = new EGraph(language);
  const free = new Map<Slot, string>();
  const bind = (namespace: "value" | "capability", name: string): [string, Slot] => {
    const slot = rootSlot(namespace, name);
    free.set(slot, name);
    return [name, slot];
  };
  const scope = {
    value: new Map(declaration.parameters.map((parameter) => bind("value", parameter.name))),
    capability: new Map(declaration.effects.flatMap((effect) => effect.name === undefined ? [] : [bind("capability", effect.name)])),
    join: new Map<string, Slot>(),
  };
  const root = new Encoder(graph).term(declaration.body, scope);
  run(graph, pass.rules, pass.limits);
  const body = new Decoder(free, reserved).term(graph.extract(root, pass.cost));
  if (isValue(body)) { throw new Error(`internal error: the optimized body of ${declaration.name} is a value`); }
  return { ...declaration, body };
};

export { rewriteFunction };
export type { Pass };
