import type { Checker, ComputRule, Site } from "#src/typing/elaboration.ts";
import type { MatchCase, Pattern, Type } from "#src/syntax.ts";
import { assignable, requireAssignable } from "#src/types/equivalence.ts";
import { combineDemands, noDemand } from "#src/effects/demand.ts";
import { element, fail } from "#src/diagnostic.ts";
import { integerRange, integerTag } from "#src/types/integers.ts";
import { normalize, typeId } from "#src/types/normalize.ts";
import { requireLinear, usage } from "#src/linearity/usage.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { EffectDemand } from "#src/effects/demand.ts";
import type { TypedMatchCase } from "#src/typing/typed.ts";
import { requireValueNames } from "#src/typing/context.ts";

// One alternative of the scrutinee's type, by its position among the alternatives.
interface Variant {
  readonly type: Type;
  readonly index: number;
}

// A variant a pattern matches, with the type each pattern name binds there. A partial match takes only some of the
// Variant's values, as an integer in the pattern does, so it does not cover the variant.
interface PatternMatch {
  readonly index: number;
  readonly partial: boolean;
  readonly bindings: Readonly<ReadonlyMap<string, Type>>;
}

// The cases elaborated so far: the variants they cover and the result type they agree on.
interface MatchState {
  readonly covered: Readonly<ReadonlySet<number>>;
  readonly cases: readonly TypedMatchCase[];
  readonly result: Type | undefined;
  readonly demand: EffectDemand;
}

interface MatchScene {
  readonly site: Site;
  readonly variants: readonly Type[];
  readonly checker: Checker;
}

type Capture = Extract<Pattern, { readonly kind: "capturePattern" }>;

// A variant matched by a case, then the others it matches, in variant order.
type Matches = readonly [PatternMatch, ...PatternMatch[]];

// Whether a tag is the decimal spelling of a value of an integer type, so a case may test a value of that type for it.
const isValueOf = (tag: string, type: Type): boolean => {
  const range = type.kind === "name" ? integerRange(type.name) : undefined;
  const value = integerTag(tag);
  return range !== undefined && value !== undefined && range[0] <= value && value <= range[1];
};

// The bindings are owned by this one match attempt; a capture adds to them as the pattern is walked.
const patternBindings = (aliases: Aliases, pattern: Pattern, variant: Variant): PatternMatch | undefined => {
  const bindings = new Map<string, Type>();
  let partial = false;
  const bind = (capture: Capture, type: Type): boolean => {
    if (bindings.has(capture.name)) {fail(capture.loc, `duplicate pattern name '${capture.name}'`);}
    bindings.set(capture.name, type);
    return true;
  };
  const visit = (current: Pattern, target: Type): boolean => {
    const normalized = normalize(aliases, target);
    if (current.kind === "capturePattern") {return bind(current, normalized);}
    if (current.kind === "tagPattern") {
      if (normalized.kind === "tag") {return normalized.value === current.value;}
      partial = true;
      return isValueOf(current.value, normalized);
    }
    if (normalized.kind !== "tuple" || normalized.items.length !== current.items.length) {return false;}
    return current.items.every((item, itemIndex) => visit(item, element(normalized.items, itemIndex, current.loc)));
  };
  return visit(pattern, variant.type) ? { index: variant.index, partial, bindings } : undefined;
};

const diverges = (aliases: Aliases, type: Type): boolean => {
  const normalized = normalize(aliases, type);
  return normalized.kind === "return" && normalized.value.kind === "name" && normalized.value.name === "!";
};

// The first case that does not diverge (`return !`) sets the result type, and a later case may only widen it: a case
// Returning `(some, x)` narrows to that variant, and a later `none` of the whole enum widens the result to the enum.
// Two cases that return different variants widen it to the expected type, when the match has one and both fit it.
const mergedResult = (aliases: Aliases, previous: Type | undefined, body: Pick<MatchCase, "loc"> & { readonly type: Type; readonly hint: Type | undefined }): Type => {
  if (previous === undefined || diverges(aliases, previous)) {return body.type;}
  if (assignable(aliases, body.type, previous)) {return previous;}
  if (assignable(aliases, previous, body.type)) {return body.type;}
  if (body.hint !== undefined && assignable(aliases, previous, body.hint) && assignable(aliases, body.type, body.hint)) {return body.hint;}
  requireAssignable(aliases, body, previous);
  return previous;
};

// Each pattern name is a linear value of the case body.
const checkCaseLinearity = (matchCase: MatchCase, bindings: PatternMatch["bindings"], scene: MatchScene): void => {
  const bodyUsage = usage(matchCase.body, new Set(scene.checker.environment.functions.keys()));
  for (const name of bindings.keys()) {requireLinear(name, bodyUsage, matchCase.pattern.loc);}
};

const matchedVariants = (matchCase: MatchCase, scene: MatchScene): Matches => {
  const { aliases } = scene.checker.environment;
  const matches = scene.variants.map((type, index) => patternBindings(aliases, matchCase.pattern, { type: normalize(aliases, type), index })).filter((match) => match !== undefined);
  const first = matches.at(0);
  if (first === undefined) {fail(matchCase.pattern.loc, "pattern cannot match the scrutinee type");}
  return [first, ...matches.slice(1)];
};

// A name the pattern binds in several variants holds any of them, so its type is the union of its types there, in
// Variant order: a catch-all `x` binds the whole scrutinee type.
const caseBindings = (aliases: Aliases, matches: Matches): Readonly<ReadonlyMap<string, Type>> => new Map([...matches[0].bindings.keys()].map((name) => {
  const types = matches.flatMap(({ bindings }) => {
    const type = bindings.get(name);
    if (type === undefined) {return [];}
    return type.kind === "union" ? type.items : [type];
  });
  const seen = new Set<number>();
  const items = types.filter((type) => {
    const key = typeId(aliases, type);
    if (seen.has(key)) {return false;}
    seen.add(key);
    return true;
  });
  return [name, items.length === 1 ? items[0] : { kind: "union", loc: matches[0].bindings.get(name)?.loc ?? items[0].loc, items }];
}));

// A case may match several variants; it binds the names of all of them and covers each.
const elaborateCase = (state: MatchState, matchCase: MatchCase, scene: MatchScene): MatchState => {
  const { site, checker } = scene;
  const { aliases } = checker.environment;
  const matches = matchedVariants(matchCase, scene);
  requireValueNames(site.context.capabilities, [...matches[0].bindings.keys()].map((name) => ({ name, loc: matchCase.pattern.loc })));
  const values = new Map([...site.context.values, ...caseBindings(aliases, matches)]);
  const body = checker.comput(matchCase.body, { context: { ...site.context, values }, hint: site.hint ?? state.result, tail: site.tail });
  const result = mergedResult(aliases, state.result, { type: body.term.type, loc: matchCase.body.loc, hint: site.hint });
  if (!checker.environment.lmir) {checkCaseLinearity(matchCase, matches[0].bindings, scene);}
  return {
    covered: new Set([...state.covered, ...matches.flatMap(({ index, partial }) => partial ? [] : [index])]),
    cases: [...state.cases, { ...matchCase, body: body.term }],
    result,
    demand: combineDemands([state.demand, body.demand]),
  };
};

const elaborateCases = (cases: readonly MatchCase[], scene: MatchScene): MatchState => {
  let state: MatchState = { covered: new Set(), cases: [], result: undefined, demand: noDemand };
  for (const matchCase of cases) {state = elaborateCase(state, matchCase, scene);}
  return state;
};

const elaborateMatch: ComputRule<"match"> = (expression) => (site, checker) => {
  const scrutinee = checker.value(expression.value, { context: site.context, hint: undefined });
  const source = normalize(checker.environment.aliases, scrutinee.term.type);
  const variants = source.kind === "union" ? source.items : [source];
  const final = elaborateCases(expression.cases, { site, variants, checker });
  if (final.covered.size !== variants.length) {fail(expression.loc, `non-exhaustive match: covered ${final.covered.size} of ${variants.length} variant(s)`);}
  if (final.result === undefined) {fail(expression.loc, "match must have at least one case");}
  return { term: { ...expression, value: scrutinee.term, cases: final.cases, type: final.result }, demand: combineDemands([scrutinee.demand, final.demand]) };
};

export { elaborateMatch };
