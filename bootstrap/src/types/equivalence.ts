import type { CapabilityInstance, Capture, Cases, Loc, Type } from "#src/syntax.ts";
import { capabilityId, captureId, capturesAssignable, normalize, sameType, withoutCaptures } from "#src/types/normalize.ts";
import { element, fail } from "#src/diagnostic.ts";
import { integerRange, integerTag } from "#src/types/integers.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { describe } from "#src/types/describe.ts";
import { dispatch } from "#src/syntax.ts";
import { effectsAssignable } from "#src/effects/reference.ts";
import { mapChildTypes } from "#src/types/substitute.ts";

type NonUnion = Exclude<Type, { readonly kind: "union" }>;

// Assignability under the program's aliases, handed to each kind's rule so the rules can recurse.
interface Relation {
  readonly aliases: Aliases;
  readonly assignable: (source: Type, target: Type) => boolean;
}

// A type found at a source location, checked against what the location expects.
interface Found {
  readonly type: Type;
  readonly loc: Loc;
}

const bothWays = (relation: Relation, left: Type, right: Type): boolean => relation.assignable(left, right) && relation.assignable(right, left);

// A thunk parameter with no written capture set takes a thunk of any locality and holds it in the call scope (elaboration.ts checkArguments), so only another such parameter accepts everything it does.
const callScoped = (aliases: Aliases, type: Type): boolean => {
  const normal = normalize(aliases, type);
  return normal.kind === "thunk" && normal.captures.length === 0;
};
const parameterAssignable = (relation: Relation, target: Type, source: Type): boolean =>
  (!callScoped(relation.aliases, target) || callScoped(relation.aliases, source)) && relation.assignable(target, source);

// A tag literal also inhabits the primitive its spelling fits.
const literalWidens = (value: string, target: Type): boolean => {
  if (target.kind !== "name") {return false;}
  const range = integerRange(target.name);
  if (range !== undefined) {
    const integer = integerTag(value);
    return integer !== undefined && range[0] <= integer && integer <= range[1];
  }
  // Every string tag is a String: a sequence of Unicode scalar values whose layout the target chooses.
  return target.name === "String";
};

// Two handler types implement the same cap instances, in any order.
const sameInstances = (aliases: Aliases, source: readonly CapabilityInstance[], target: readonly CapabilityInstance[]): boolean => {
  const sourceIds = new Set(source.map((instance) => capabilityId(aliases, instance)));
  const targetIds = new Set(target.map((instance) => capabilityId(aliases, instance)));
  return sourceIds.size === targetIds.size && [...sourceIds].every((id) => targetIds.has(id));
};

// A call or clause scope the checker opens: its name is @ and its number (typing/parameters.ts), which no variable's is.
const isScope = (capture: Capture): boolean => capture.args === undefined && capture.capability.startsWith("@");

// The scope the checker opens with the number.
const scopeCapture = (number: number, loc: Loc): Capture => ({ capability: `@${number}`, loc });

// Everything a type captures: the capability variables and the call and clause scopes its thunks and handlers are local to.
const capturesOf = (aliases: Aliases, type: Type): readonly Capture[] => {
  const normal = normalize(aliases, type);
  if (normal.kind === "thunk") {return [...normal.captures, ...capturesOf(aliases, normal.computation)];}
  if (normal.kind === "handler") {return normal.captures;}
  if (normal.kind === "tuple" || normal.kind === "union") {return [...(normal.captures ?? []), ...normal.items.flatMap((item) => capturesOf(aliases, item))];}
  if (normal.kind === "mu") {return [...(normal.captures ?? []), ...capturesOf(aliases, normal.body)];}
  return normal.kind === "return" ? capturesOf(aliases, normal.value) : [];
};

// Each handler sees a source of its kind and a target of any kind, both normalized.
const assigning: Cases<NonUnion, (target: Type, relation: Relation) => boolean> = {
  // A tag value carries no data, so a tag without arguments widens to the same tag at any arguments, never the other way.
  // A tag's arguments name its type's identity apart from locality, so they compare without their capture sets.
  tag: (source) => (target, relation) => {
    if (target.kind !== "tag") {return (source.args ?? []).length === 0 && literalWidens(source.value, target);}
    const args = source.args ?? [];
    const targetArgs = target.args ?? [];
    return source.value === target.value && (args.length === 0 || (args.length === targetArgs.length
      && args.every((argument, index) => bothWays(relation, withoutCaptures(argument), withoutCaptures(element(targetArgs, index, source.loc))))));
  },
  name: (source) => (target, relation) => target.kind === "name" && source.name === target.name && source.args.length === target.args.length
    && source.args.every((argument, index) => bothWays(relation, argument, element(target.args, index, source.loc))),
  tuple: (source) => (target, relation) => target.kind === "tuple" && source.items.length === target.items.length
    && source.items.every((item, index) => relation.assignable(item, element(target.items, index, source.loc))),
  // A recursive value may widen its locality: the types agree but for their capture sets, and the target's captures hold the source's.
  mu: (source) => (target, relation) => target.kind === "mu" && sameType(relation.aliases, withoutCaptures(source), withoutCaptures(target))
    && capturesAssignable(relation.aliases, capturesOf(relation.aliases, source), capturesOf(relation.aliases, target)),
  // A computation that cannot abort may stand where one that may abort is expected, not the other way.
  thunk: (source) => (target, relation) => target.kind === "thunk" && (target.aborts || !source.aborts || ["handler", "bundle"].includes(normalize(relation.aliases, source.computation).kind)) && effectsAssignable(relation.aliases, source.effects, target.effects)
    && relation.assignable(source.computation, target.computation)
    && capturesAssignable(relation.aliases, source.captures, target.captures),
  return: (source) => (target, relation) => target.kind === "return" && relation.assignable(source.value, target.value),
  function: (source) => (target, relation) => target.kind === "function" && (target.aborts || !source.aborts) && source.parameters.length === target.parameters.length
    && effectsAssignable(relation.aliases, source.effects, target.effects)
    // Parameters are contravariant: the target's parameter must be assignable to the source's.
    && source.parameters.every((parameter, index) => parameterAssignable(relation, element(target.parameters, index, source.loc), parameter))
    && relation.assignable(source.result, target.result),
  forall: (source) => (target, relation) => target.kind === "forall" && sameType(relation.aliases, source, target),
  bundle: (source) => (target, relation) => target.kind === "bundle" && target.entries.every((entry) => {
    const found = source.entries.find(({ tag }) => tag === entry.tag);
    return found !== undefined && relation.assignable(found.type, entry.type);
  }),
  handler: (source) => (target, relation) => target.kind === "handler" && bothWays(relation, source.result, target.result)
    && effectsAssignable(relation.aliases, source.effects, target.effects)
    && sameInstances(relation.aliases, source.capabilities, target.capabilities)
    && capturesAssignable(relation.aliases, source.captures, target.captures),
};

const aggregateCapturesAgree = (aliases: Aliases, source: Type, target: Type): boolean => !(
    (source.kind === "tuple" || source.kind === "union" || source.kind === "mu") && source.kind === target.kind && (source.captures !== undefined || target.captures !== undefined)
    && !capturesAssignable(aliases, source.captures ?? capturesOf(aliases, source), target.captures ?? capturesOf(aliases, target)));

const assignable = (aliases: Aliases, sourceType: Type, targetType: Type): boolean => {
  const [source, target] = [normalize(aliases, sourceType), normalize(aliases, targetType)];
  if (!aggregateCapturesAgree(aliases, source, target)) {return false;}

  if (source.kind === "name" && source.name === "!") {return true;}
  if (source.kind === "union") {return source.items.every((item) => assignable(aliases, item, target));}
  if (target.kind === "union") {return target.items.some((item) => assignable(aliases, source, item));}
  return dispatch(source, assigning)(target, { aliases, assignable: (left, right) => assignable(aliases, left, right) });
};

const operationAssignable = (aliases: Aliases, source: Extract<Type, { kind: "function" }>, target: Extract<Type, { kind: "function" }>): boolean => source.parameters.length === target.parameters.length
  && source.parameters.every((parameter, index) => bothWays({ aliases, assignable: (left, right) => assignable(aliases, left, right) }, parameter, element(target.parameters, index, source.loc)))
  && assignable(aliases, source.result, target.result);

// Whether running or forcing a value of this type may abort: a `thunk!` or `fn!` anywhere in what it holds.
const abortsOf = (aliases: Aliases, type: Type, captureAborts: (capture: Capture) => boolean = isScope): boolean => {
  const normal = normalize(aliases, type);
  if (normal.kind === "thunk") {return normal.aborts || abortsOf(aliases, normal.computation, captureAborts);}
  if (normal.kind === "function" || normal.kind === "handler") {return normal.kind === "function" ? normal.aborts : normal.captures.some(captureAborts);}
  if (normal.kind === "tuple" || normal.kind === "union" || normal.kind === "bundle") {return (normal.kind === "bundle" ? normal.entries.map(({ type: member }) => member) : normal.items).some((item) => abortsOf(aliases, item, captureAborts));}
  if (normal.kind === "mu" || normal.kind === "forall") {return abortsOf(aliases, normal.body, captureAborts);}
  return normal.kind === "return" && abortsOf(aliases, normal.value, captureAborts);
};

// The scopes a type is local to: a callee's parameter belongs to its call and an aborting thunk to its handler clause, and a type that mentions one cannot be formed outside it.
const scopesOf = (aliases: Aliases, type: Type): readonly Capture[] => capturesOf(aliases, type).filter((capture) => isScope(capture));

// The type with its call-scope captures lifted, to tell an escape from an ordinary mismatch.
const freed = (aliases: Aliases, type: Type): Type => {
  const normal = normalize(aliases, type);
  if (normal.kind === "thunk") {return { ...normal, captures: normal.captures.filter((capture) => !isScope(capture)), computation: freed(aliases, normal.computation) };}
  if (normal.kind === "tuple" || normal.kind === "union") {return { ...normal, captures: normal.captures?.filter((capture) => !isScope(capture)), items: normal.items.map((item) => freed(aliases, item)) };}
  if (normal.kind === "mu") {return { ...normal, captures: normal.captures?.filter((capture) => !isScope(capture)), body: freed(aliases, normal.body) };}
  if (normal.kind === "handler") {return { ...normal, captures: normal.captures.filter((capture) => !isScope(capture)) };}
  return normal.kind === "return" ? { ...normal, value: freed(aliases, normal.value) } : normal;
};

// The type with the capability variables its captures name replaced, as a call's result is at the caller's variables for
// The callee's formal ones; `renames` is by the replaced variable's number (captureId).
const renameCaptures = (aliases: Aliases, type: Type, renames: Readonly<ReadonlyMap<number, Capture>>): Type => {
  const rename = (captures: readonly Capture[]): readonly Capture[] => captures.map((capture) => renames.get(captureId(aliases, capture)) ?? capture);
  const inner = mapChildTypes(type, (child) => renameCaptures(aliases, child, renames));
  return "captures" in inner && inner.captures !== undefined ? { ...inner, captures: rename(inner.captures) } : inner;
};

const requireAssignable = (aliases: Aliases, found: Found, target: Type): void => {
  if (assignable(aliases, found.type, target)) {return;}
  const scope = scopesOf(aliases, found.type).at(0)?.capability;
  if (scope !== undefined && assignable(aliases, freed(aliases, found.type), target)) {fail(found.loc, `${describe(found.type)} is local to the scope ${scope} and cannot be returned or stored out of it; expected ${describe(target)}`);}
  fail(found.loc, `type mismatch: expected ${describe(target)}, found ${describe(found.type)}`);
};

// A cap instance fills a requirement for the same cap when its type arguments are no more local than the requirement's:
// A clause takes arguments of any locality, and its results, typed at the filling instance, then fit the requirement's.
const instanceFills = (aliases: Aliases, available: CapabilityInstance, required: CapabilityInstance): boolean =>
  capabilityId(aliases, available) === capabilityId(aliases, required)
  && (available.args ?? []).every((argument, index) => capturesAssignable(aliases, capturesOf(aliases, argument), capturesOf(aliases, element(required.args ?? [], index, required.loc))));

export { atLocality, capabilityId, captureId, distinctCaptures, hasCapture, normalize, sameType, withoutCaptures } from "#src/types/normalize.ts";
export { abortsOf, assignable, capturesOf, isScope, scopeCapture, instanceFills, operationAssignable, renameCaptures, requireAssignable };
