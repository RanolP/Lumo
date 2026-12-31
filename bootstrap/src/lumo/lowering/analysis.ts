import type { ElaboratedFunction, ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import { BodyCaptures } from "#src/lumo/lowering/body-captures.ts";
import { CaptureAnalysis } from "#src/lumo/lowering/captures.ts";
import { Cells } from "#src/lumo/lowering/cells.ts";
import type { EffectReference } from "#src/syntax.ts";
import type { FunctionContext } from "#src/lumo/lowering/function-captures.ts";
import { Supplies } from "#src/lumo/lowering/supplies.ts";
import { abortingCapabilities } from "#src/lumo/lowering/capabilities.ts";
import { functionSummaries } from "#src/lumo/lowering/summaries.ts";
import { importedEffects } from "#src/lumo/lowering/imported-effects.ts";

// What lowering a module knows before it lowers any function: which types hold cells, each function's summary, the caps
// With an fn! operation, and, for one function at a time, the captures of its body, worked out once for its lowering.
interface ModuleAnalysis {
  readonly aborting: Readonly<ReadonlySet<string>>;
  readonly function: (fn: ElaboratedFunction) => Omit<FunctionContext, "used">;
}

// Analyses a module; `declared` has the LTIR effects of every function it may import, by LTIR name.
const analyseModule = (module: ElaboratedModule, declared: Readonly<ReadonlyMap<string, readonly EffectReference[]>> | undefined): ModuleAnalysis => {
  const imported = importedEffects(module, declared);
  const cells = new Cells();
  const supplies = new Supplies(module.functions.map((fn) => fn.body));
  const reserved = module.functions.map((fn) => fn.binding.name);
  const summaries = functionSummaries(module, imported, { cells, supplies, reserved });
  const shared = { analysis: new CaptureAnalysis(module.functions, cells), summaries, cells, reserved, aborting: abortingCapabilities(module) };
  const facts = { effects: summaries.required, holds: summaries.holds, imported: summaries.imported, cells, supplies };
  return { aborting: shared.aborting, function: (fn) => ({ ...shared, body: new BodyCaptures(fn.body, facts) }) };
};

export { analyseModule };
export type { ModuleAnalysis };
