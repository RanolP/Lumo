import type { CapabilityInstance, Capture, Comput, EffectReference } from "#src/syntax.ts";
import type { CaptureScope, FunctionContext } from "#src/lumo/lowering/function-context.ts";
import type { ElaboratedFunction, Expression } from "#src/lumo/typing/elaborated.ts";
import { argumentFor, effectInstance } from "#src/effects/arguments.ts";
import { calledEffects, calleeEffects, runtimeId } from "#src/lumo/lowering/integers.ts";
import { declared, summarize } from "#src/lumo/lowering/summaries.ts";
import { distinctCaptures, hasCapture, noAliases } from "#src/types/normalize.ts";
import { handedOnce, handing, isOwnVariable, refuseAborting, requirementName } from "#src/lumo/lowering/capabilities.ts";
import type { Summary } from "#src/lumo/lowering/summaries.ts";
import { namedInstance } from "#src/effects/variables.ts";
import { runtimeEffects } from "#src/lumo/lowering/signatures.ts";
import { variableCapture } from "#src/syntax.ts";

type FunctionSource = Pick<ElaboratedFunction, "signature" | "parameters" | "body" | "loc">;
type Call = Extract<Expression, { readonly kind: "call" }>;
// The variable a requirement binds: a named one its name, an unnamed one its instance.
const requirementVariable = (effect: EffectReference): CapabilityInstance => effect.name === undefined ? effectInstance(effect, effect.loc) : namedInstance(effect.name, effect.loc);

// The requirements a lowered function declares, the captures its values hold, and the capabilities its calls pass, by name.
const FunctionCaptures = class {
  private readonly context: FunctionContext;
  public constructor(context: FunctionContext) { this.context = context; }
  // A closure names what it holds as the function it is made in does; the rest, by the names in place.
  public captures(expression: Expression, scope: CaptureScope): readonly Capture[] {
    const held = this.context.body.held(expression).map(({ effect, inClosure }) => (inClosure ? scope.held?.get(runtimeId(effect)) ?? (scope.functionRuntime ?? scope.runtime)?.get(runtimeId(effect)) : scope.runtime?.get(runtimeId(effect))) ?? effectInstance(effect, effect.loc));
    return distinctCaptures(noAliases, [...this.context.analysis.expression(expression, new Map()).flatMap((binding) => scope.captures.get(binding) ?? []), ...held.map((variable) => variableCapture(variable))]);
  }
  // Whether the captures hold any the expression does not, which a result of it then has room for.
  public holdsBeyond(expression: Expression, scope: CaptureScope, captures: readonly Capture[]): boolean {
    const own = this.captures(expression, scope);
    return captures.some((capture) => !hasCapture(noAliases, own, capture));
  }
  // A function that requires a cap with an fn! operation, or a closure that holds one, may not return: it is fn!.
  public runtime(source: FunctionSource, outer: CaptureScope): { readonly scope: CaptureScope; readonly effects: readonly EffectReference[]; readonly aborts: boolean } {
    const typeNames = [...outer.typeNames, ...source.signature.typeParameters.map((parameter) => parameter.name)];
    const summary = summarize(source.signature, this.context.body.of(source.body), this.context.cells);
    // A closure that calls through a handler it holds from a with around it aborts out of itself when that handler does.
    const held = outer.boxed === true ? calledEffects(source.body, this.context.summaries.required).filter((effect) => outer.held?.has(runtimeId(effect)) === true) : [];
    const aborting = [...summary.required, ...held].filter((effect) => this.context.aborting.has(effect.capability));
    if (outer.returns === true && aborting.length > 0) { return refuseAborting(source.loc, aborting); }
    const effects = outer.boxed === true ? [] : this.namedEffects(summary, outer);
    const runtime = outer.boxed === true ? outer.runtime : new Map(effects.map((effect) => [runtimeId(effect), requirementVariable(effect)]));
    return { scope: { captures: new Map(outer.captures), typeNames, runtime, functionRuntime: outer.boxed === true ? outer.functionRuntime : runtime, boxed: outer.boxed, ...outer.abortCarry === undefined ? {} : { abortCarry: outer.abortCarry } }, effects, aborts: aborting.length > 0 };
  }
  public heldOutsideClosures(expression: Expression): readonly EffectReference[] { return this.context.body.heldOutsideClosures(expression); }
  public callCapabilities(expression: Call, scope: CaptureScope): Extract<Comput, { readonly kind: "call" }>["capabilityArguments"] {
    const { callee } = expression;
    if (callee.type.kind === "box") { return []; }
    const known = callee.kind === "reference" && this.context.summaries.declared.has(callee.binding);
    const required = known ? calleeEffects(expression, this.context.summaries.declared) : runtimeEffects(expression.loc);
    // A closure passes on what it captured by writing it, its own variable too: a slot left out takes only a requirement's.
    return handedOnce(required.flatMap((effect) => {
      const variable = scope.runtime?.get(runtimeId(effect)) ?? effectInstance(effect, expression.loc);
      return scope.boxed === true ? [argumentFor(effect, variable, expression.loc)] : handing(effect, variable, expression.loc);
    }));
  }
  // A clause names a requirement the with hands over by the with's name for it, and the others as its callers pass them.
  private namedEffects(summary: Summary, outer: CaptureScope): readonly EffectReference[] {
    const passed = (effect: EffectReference): string | undefined => { const variable = outer.runtime?.get(runtimeId(effect)); return outer.clause === true && variable !== undefined && !isOwnVariable(variable, effect) ? requirementName(variable) : undefined; };
    const effects = declared(summary, this.context.reserved).map((effect): EffectReference => {
      const name = passed(effect);
      return name === undefined ? effect : { kind: effect.kind, loc: effect.loc, capability: effect.capability, args: effect.args, name };
    });
    for (const effect of effects) { if (effect.name !== undefined) { this.context.used.add(effect.name); } }
    return effects;
  }
};

export { FunctionCaptures };
export type { CaptureScope, FunctionContext } from "#src/lumo/lowering/function-context.ts";
export type { FunctionSource };
