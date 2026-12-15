import type { Binding, ElaboratedFunction, Expression } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityArgument, Comput, EffectReference, Loc, Value } from "#src/syntax.ts";
import { argumentFor, effectInstance, namedInstance, variableOf } from "#src/effects/arguments.ts";
import { calledEffects, calleeEffects, instantiated, runtimeKey, runtimeName } from "#src/lumo/lowering/integers.ts";
import { capturedNames, summarize } from "#src/lumo/lowering/summaries.ts";
import type { BodyCaptureFacts } from "#src/lumo/lowering/body-captures.ts";
import type { CaptureAnalysis } from "#src/lumo/lowering/captures.ts";
import type { CellFacts } from "#src/lumo/lowering/cells.ts";
import type { Summaries } from "#src/lumo/lowering/summaries.ts";
import { describeCapability } from "#src/types/describe.ts";
import { runtimeEffects } from "#src/lumo/lowering/signatures.ts";

type FunctionSource = Pick<ElaboratedFunction, "signature" | "parameters" | "body" | "loc">;
type Call = Extract<Expression, { readonly kind: "call" }>;
interface CaptureScope {
  readonly captures: Readonly<ReadonlyMap<Binding, readonly string[]>>;
  readonly typeNames: readonly string[];
  readonly runtime?: Readonly<ReadonlyMap<string, string>>;
  // The names of the enclosing function's own requirements, which a with or a call's impl may shadow in runtime.
  readonly functionRuntime?: Readonly<ReadonlyMap<string, string>>;
  readonly boxed?: boolean;
  // A clause of an impl written in a with names what it requires as the with does, so the with hands it over.
  readonly clause?: boolean;
  // The handlers of the withs around that chose an impl that may abort or wrote one in place: a closure made in their
  // Scope holds them rather than rebuilding the impl.
  readonly held?: Readonly<ReadonlyMap<string, string>>;
  // In a clause of an impl written in a with whose block changes places: their values from before it, which an abort
  // Gives back with its own.
  readonly abortCarry?: readonly Value[];
}
// What lowering one function reads of the module's analysis: the functions' summaries, the captures of the body being
// Lowered, the module's functions' names, which a requirement's name avoids, and the names the lowering has used.
interface FunctionContext {
  readonly analysis: Readonly<InstanceType<typeof CaptureAnalysis>>;
  readonly summaries: Summaries;
  readonly cells: CellFacts;
  readonly body: BodyCaptureFacts;
  readonly reserved: readonly string[];
  readonly imported: Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
  readonly aborting: Readonly<ReadonlySet<string>>;
  readonly used: Readonly<Set<string>>;
}
const distinct = (items: readonly string[]): readonly string[] => [...new Set(items)];
// An imported function declares its requirements in LTIR already, named ones with the name its callers pass them by.
const importedCapabilities = (required: readonly EffectReference[], runtime: Readonly<ReadonlyMap<string, string>> | undefined, loc: Loc): readonly CapabilityArgument[] => required.flatMap((effect) => {
  const unnamed = describeCapability({ capability: effect.capability, args: effect.args, loc: effect.loc });
  const passed = runtime?.get(runtimeKey(effect));
  return effect.name !== undefined || passed !== unnamed ? [argumentFor(effect, variableOf(passed ?? unnamed, effect, loc), loc)] : [];
});

// The requirements a lowered function declares, the captures its values hold, and the capabilities its calls pass, by name.
const FunctionCaptures = class {
  private readonly context: FunctionContext;
  public constructor(context: FunctionContext) { this.context = context; }
  // A closure names what it holds as the function it is made in does; the rest, by the names in place.
  public captures(expression: Expression, scope: CaptureScope): readonly string[] {
    const held = this.context.body.held(expression).map(({ effect, inClosure }) => (inClosure ? scope.held?.get(runtimeKey(effect)) ?? (scope.functionRuntime ?? scope.runtime)?.get(runtimeKey(effect)) : scope.runtime?.get(runtimeKey(effect))) ?? describeCapability(effect));
    return distinct([...this.context.analysis.expression(expression, new Map()).flatMap((binding) => scope.captures.get(binding) ?? []), ...held]);
  }
  // A function that requires a cap with an fn! operation, or a closure that holds one, may not return: it is fn!.
  public runtime(source: FunctionSource, outer: CaptureScope): { readonly scope: CaptureScope; readonly effects: readonly EffectReference[]; readonly aborts: boolean } {
    const typeNames = [...outer.typeNames, ...source.signature.typeParameters.map((parameter) => parameter.name)];
    const { required, captured } = summarize(source.signature, this.context.body.of(source.body), this.context.cells);
    // A closure that calls through a handler it holds from a with around it aborts out of itself when that handler does.
    const held = outer.boxed === true ? calledEffects(source.body, this.context.summaries.required).filter((effect) => outer.held?.has(runtimeKey(effect)) === true) : [];
    const aborts = [...required, ...held].some((effect) => this.context.aborting.has(effect.capability));
    const effects = outer.boxed === true ? [] : this.namedEffects(required, captured, outer);
    const runtime = outer.boxed === true ? outer.runtime : new Map(effects.map((effect) => [runtimeKey(effect), effect.name ?? describeCapability(effect)]));
    return { scope: { captures: new Map(outer.captures), typeNames, runtime, functionRuntime: outer.boxed === true ? outer.functionRuntime : runtime, boxed: outer.boxed, ...outer.abortCarry === undefined ? {} : { abortCarry: outer.abortCarry } }, effects, aborts };
  }
  public heldOutsideClosures(expression: Expression): readonly EffectReference[] { return this.context.body.heldOutsideClosures(expression); }
  public callCapabilities(expression: Call, scope: CaptureScope): Extract<Comput, { readonly kind: "call" }>["capabilityArguments"] {
    const { callee } = expression; const { imported, summaries } = this.context;
    if (callee.kind === "reference" && imported.has(callee.binding)) { return importedCapabilities(instantiated(expression, imported.get(callee.binding) ?? []), scope.runtime, expression.loc); }
    const fn = callee.kind === "reference" && summaries.holds.has(callee.binding) ? callee.binding : undefined;
    const required = fn === undefined ? runtimeEffects(expression.loc) : calleeEffects(expression, summaries.required);
    if (callee.type.kind === "box") { return []; }
    // The callee names a captured requirement by its own instance, `PartialOrd[T]`, before the call's type arguments fill it.
    const names = fn === undefined ? [] : capturedNames(fn, summaries, this.context.reserved);
    // A closure passes on what it captured, as Alloc, which keeps its variable's name.
    return required.flatMap((effect, index) => {
      const name = names[index];
      const passed = scope.runtime?.get(runtimeKey(effect));
      if (name === undefined && passed === describeCapability(effect) && scope.boxed !== true) { return []; }
      const variable = variableOf(passed ?? describeCapability(effect), effect, expression.loc);
      return [{ loc: expression.loc, target: name === undefined ? effectInstance(effect, expression.loc) : namedInstance(name, expression.loc), variable }];
    });
  }
  // A clause names a requirement the with hands over by the with's name for it, and a captured one by the name its callers
  // Pass it by.
  private namedEffects(required: readonly EffectReference[], captured: readonly EffectReference[], outer: CaptureScope): readonly EffectReference[] {
    const named = new Set(captured.map((effect) => runtimeKey(effect)));
    const passed = (effect: EffectReference): string | undefined => { const name = outer.runtime?.get(runtimeKey(effect)); return outer.clause === true && name !== undefined && name !== describeCapability(effect) ? name : undefined; };
    const effects = required.map((effect) => {
      const name = passed(effect) ?? (named.has(runtimeKey(effect)) ? runtimeName(effect, this.context.reserved) : undefined);
      return name === undefined ? effect : { kind: effect.kind, loc: effect.loc, capability: effect.capability, args: effect.args, name };
    });
    for (const effect of effects) { if (effect.name !== undefined) { this.context.used.add(effect.name); } }
    return effects;
  }
};

export { FunctionCaptures };
export type { CaptureScope, FunctionContext, FunctionSource };
