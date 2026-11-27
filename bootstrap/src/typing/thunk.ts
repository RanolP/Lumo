import type { Checker, ComputRule, Elaborated, ValueOf, ValueSite } from "#src/typing/elaboration.ts";
import { combineDemands, inferredEffects, noDemand, requireEffects } from "#src/effects/demand.ts";
import { effectRowSet, effectSet } from "#src/effects/reference.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { EffectReference } from "#src/syntax.ts";
import type { TypedValue } from "#src/typing/typed.ts";
import { fail } from "#src/diagnostic.ts";
import { freeNames } from "#src/scope/traverse.ts";
import { includeRowRequirements } from "#src/effects/row.ts";
import { normalize } from "#src/types/normalize.ts";

// A thunk body sees no enclosing join, abort or handler.
const isolated = (context: CheckContext): CheckContext => ({ ...context, joins: new Map(), aborts: [], allowFunctionAbort: false, handledEffects: new Set() });

// The thunk's effect set: the expected thunk type's, or else inferred by a first pass over the body from every capability it uses outside a handler.
// That pass checks the body against the surrounding effect set, so a capability it takes from the surrounding row stays owed there.
const thunkEffects = (expression: ValueOf<"thunk">, { context, hint }: ValueSite, checker: Checker): Elaborated<readonly EffectReference[]> => {
  const target = hint === undefined ? undefined : normalize(checker.environment.aliases, hint);
  if (target?.kind === "thunk") {return { term: target.effects, demand: noDemand };}
  const inference = checker.comput(expression.body, { context: isolated(context), hint: undefined, tail: true });
  return { term: inferredEffects(inference.demand), demand: { viaRow: inference.demand.viaRow, unhandled: [] } };
};

const elaborateThunk = (expression: ValueOf<"thunk">, site: ValueSite, checker: Checker): Elaborated<TypedValue> => {
  const declared = thunkEffects(expression, site, checker);
  const context = { ...isolated(site.context), effects: effectSet(site.context.aliases, declared.term), effectRows: effectRowSet(declared.term) };
  const body = checker.comput(expression.body, { context, hint: undefined, tail: true });
  const effects = includeRowRequirements(declared.term, body.demand, { aliases: site.context.aliases, loc: expression.loc });
  const captures = freeNames(expression.body).capabilities.filter((name) => site.context.capabilities.has(name));
  return { term: { ...expression, body: body.term, type: { kind: "thunk", effects, computation: body.term.type, captures, loc: expression.loc } }, demand: declared.demand };
};

const elaborateForce: ComputRule<"force"> = (expression) => ({ context }, checker) => {
  const value = checker.value(expression.value, { context, hint: undefined });
  const type = normalize(checker.environment.aliases, value.term.type);
  if (type.kind !== "thunk") {fail(expression.loc, "force requires a thunk");}
  const owed = requireEffects(type.effects, context, expression.loc);
  return { term: { ...expression, value: value.term, mayAbort: type.effects.length > 0, type: type.computation }, demand: combineDemands([value.demand, owed]) };
};

export { elaborateForce, elaborateThunk };
