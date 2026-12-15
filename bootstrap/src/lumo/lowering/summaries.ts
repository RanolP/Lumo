import type { Binding, ElaboratedFunction, ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import { effectSet, isAlloc, runtimeKey, runtimeName, withoutName } from "#src/lumo/lowering/integers.ts";
import { BodyCaptures } from "#src/lumo/lowering/body-captures.ts";
import type { CellFacts } from "#src/lumo/lowering/cells.ts";
import type { EffectReference } from "#src/syntax.ts";
import type { NodeCaptures } from "#src/lumo/lowering/capture-walk.ts";
import type { SupplyFacts } from "#src/lumo/lowering/integers.ts";

type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
// What a function requires, the requirements it captures and so names, and what its result holds.
interface Summary {
  readonly required: readonly EffectReference[];
  readonly captured: readonly EffectReference[];
  readonly holds: readonly EffectReference[];
}
// Each function's summary by column: `required` has the imported functions' requirements too; the other columns have the
// Module's own functions only.
interface Summaries {
  readonly required: Requirements;
  readonly captured: Requirements;
  readonly holds: Requirements;
  readonly imported: Readonly<ReadonlySet<Binding>>;
}

// A function's summary from its body's captures. A result that holds a cell holds what its body's value does, which the
// Function requires. A captured requirement is named, as an instance's variable cannot be written in a capture set;
// Alloc's variable is Alloc.
const summarize = (signature: ElaboratedFunction["signature"], body: NodeCaptures, cells: CellFacts): Summary => {
  const resultCaptures = cells.containsCell(signature.result) ? body.runtime : [];
  const captured = [...body.captured, ...resultCaptures].filter((effect) => !isAlloc(effect));
  return { required: effectSet([...body.required, ...resultCaptures]), captured: effectSet(captured), holds: effectSet(body.runtime) };
};

// Imported functions start with their declared requirements, unnamed; the module's own functions' summaries grow to a
// Fixpoint, each from one walk of its body that reads its callees' summaries.
const functionSummaries = (module: ElaboratedModule, imported: Requirements, { cells, supplies }: { readonly cells: CellFacts; readonly supplies: SupplyFacts }): Summaries => {
  const required = new Map<Binding, readonly EffectReference[]>([...module.imported.map((binding) => [binding, (imported.get(binding) ?? []).map((effect) => withoutName(effect))] as const), ...module.functions.map((fn) => [fn.binding, []] as const)]);
  const captured = new Map<Binding, readonly EffectReference[]>(module.functions.map((fn) => [fn.binding, []]));
  const holds = new Map<Binding, readonly EffectReference[]>(module.functions.map((fn) => [fn.binding, []]));
  const facts = { effects: required, holds, cells, supplies, imported: new Set(module.imported) };
  const update = (): boolean => module.functions.map((fn) => {
    const summary = summarize(fn.signature, new BodyCaptures(fn.body, facts).of(fn.body), cells);
    const changed = summary.required.length !== required.get(fn.binding)?.length || summary.holds.length !== holds.get(fn.binding)?.length;
    required.set(fn.binding, summary.required);
    captured.set(fn.binding, summary.captured);
    holds.set(fn.binding, summary.holds);
    return changed;
  }).some(Boolean);
  while (update()) {
    // Summaries only grow, including across recursive call cycles.
  }
  return { required, captured, holds, imported: facts.imported };
};

// The names a callee of the module declares its captured requirements by, `runtime_L4core10PartialOrdT`, by position among
// Its requirements.
const capturedNames = (callee: Binding, summaries: Summaries, reserved: readonly string[]): readonly (string | undefined)[] => {
  const captured = summaries.captured.get(callee);
  if (captured === undefined) { return []; }
  const named = new Set(captured.map((effect) => runtimeKey(effect)));
  return (summaries.required.get(callee) ?? []).map((own) => named.has(runtimeKey(own)) ? runtimeName(own, reserved) : undefined);
};

export { capturedNames, functionSummaries, summarize };
export type { Summaries, Summary };
