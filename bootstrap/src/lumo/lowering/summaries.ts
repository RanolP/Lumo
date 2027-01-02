import type { Binding, ElaboratedFunction, ElaboratedModule, Expression } from "#src/lumo/typing/elaborated.ts";
import { effectSet, isAlloc, runtimeId, runtimeName, withoutName } from "#src/lumo/lowering/integers.ts";
import type { BodyCaptureFacts } from "#src/lumo/lowering/body-captures.ts";
import { BodyCaptures } from "#src/lumo/lowering/body-captures.ts";
import type { CellFacts } from "#src/lumo/lowering/cells.ts";
import type { EffectReference } from "#src/syntax.ts";
import type { NodeCaptures } from "#src/lumo/lowering/capture-walk.ts";
import type { SupplyFacts } from "#src/lumo/lowering/integers.ts";
import { children } from "#src/lumo/typing/elaborated.ts";

type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
// What a function requires, the requirements it captures and so names, and what its result holds.
interface Summary {
  readonly required: readonly EffectReference[];
  readonly captured: readonly EffectReference[];
  readonly holds: readonly EffectReference[];
}
// Each function's summary by column: `required` and `declared`, the requirements with the names they are passed by, have
// The imported functions' too; `holds` has the module's own functions only.
interface Summaries {
  readonly required: Requirements;
  readonly declared: Requirements;
  readonly holds: Requirements;
  readonly imported: Readonly<ReadonlySet<Binding>>;
  // Each own function's body captures, walked against the final summaries.
  readonly bodies: Readonly<ReadonlyMap<Binding, BodyCaptureFacts>>;
}

// A function's summary from its body's captures. A result that holds a cell holds what its body's value does, which the
// Function requires. A captured requirement is named, as an instance's variable cannot be written in a capture set;
// Alloc's variable is Alloc.
const summarize = (signature: ElaboratedFunction["signature"], body: NodeCaptures, cells: CellFacts): Summary => {
  const resultCaptures = cells.containsCell(signature.result) ? body.runtime : [];
  const captured = [...body.captured, ...resultCaptures].filter((effect) => !isAlloc(effect));
  return { required: effectSet([...body.required, ...resultCaptures]), captured: effectSet(captured), holds: effectSet(body.runtime) };
};

// The summary's requirements with the names its captured ones are passed by, `runtime_L4core10PartialOrd1T`.
const declared = ({ required, captured }: Pick<Summary, "required" | "captured">, reserved: readonly string[]): readonly EffectReference[] => {
  const named = new Set(captured.map((effect) => runtimeId(effect)));
  return required.map((effect) => named.has(runtimeId(effect)) ? { ...withoutName(effect), name: runtimeName(effect, reserved) } : effect);
};

// The functions a body names.
const namedIn = (expression: Expression): readonly Binding[] => expression.kind === "reference" ? [expression.binding] : children(expression).flatMap((child) => namedIn(child));

// The module's functions, each after the functions it names, so most summaries settle in their first walk.
const calleesFirst = (functions: readonly ElaboratedFunction[]): readonly ElaboratedFunction[] => {
  const byBinding = new Map(functions.map((fn) => [fn.binding, fn]));
  const ordered = new Set<ElaboratedFunction>();
  const visit = (fn: ElaboratedFunction | undefined): void => {
    if (fn === undefined || !byBinding.delete(fn.binding)) { return; }
    for (const binding of namedIn(fn.body)) { visit(byBinding.get(binding)); }
    ordered.add(fn);
  };
  for (const fn of functions) { visit(fn); }
  return [...ordered];
};

// Imported functions start with their declared requirements, unnamed; the module's own functions' summaries grow to a
// Fixpoint, each from one walk of its body that reads its callees' summaries. A summary that does not grow stays as it
// Was, so the last round's walks, which grow none, read the final summaries.
const functionSummaries = (module: ElaboratedModule, imported: Requirements, { cells, supplies, reserved }: { readonly cells: CellFacts; readonly supplies: SupplyFacts; readonly reserved: readonly string[] }): Summaries => {
  const required = new Map<Binding, readonly EffectReference[]>([...module.imported.map((binding) => [binding, (imported.get(binding) ?? []).map((effect) => withoutName(effect))] as const), ...module.functions.map((fn) => [fn.binding, []] as const)]);
  const captured = new Map<Binding, readonly EffectReference[]>(module.functions.map((fn) => [fn.binding, []]));
  const holds = new Map<Binding, readonly EffectReference[]>(module.functions.map((fn) => [fn.binding, []]));
  const facts = { effects: required, holds, cells, supplies, imported: new Set(module.imported) };
  const bodies = new Map<Binding, BodyCaptureFacts>();
  const update = (fn: ElaboratedFunction): boolean => {
    const body = new BodyCaptures(fn.body, facts);
    const summary = summarize(fn.signature, body.of(fn.body), cells);
    bodies.set(fn.binding, body);
    captured.set(fn.binding, summary.captured);
    if (summary.required.length === required.get(fn.binding)?.length && summary.holds.length === holds.get(fn.binding)?.length) { return false; }
    required.set(fn.binding, summary.required);
    holds.set(fn.binding, summary.holds);
    return true;
  };
  const ordered = calleesFirst(module.functions);
  while (ordered.map((fn) => update(fn)).some(Boolean)) {
    // Summaries only grow, including across recursive call cycles.
  }
  const own = module.functions.map(({ binding }) => [binding, declared({ required: required.get(binding) ?? [], captured: captured.get(binding) ?? [] }, reserved)] as const);
  return { required, declared: new Map([...imported, ...own]), holds, imported: facts.imported, bodies };
};

export { declared, functionSummaries, summarize };
export type { Summaries, Summary };
