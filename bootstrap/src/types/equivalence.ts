import type { CapabilityInstance, Capture, Cases, Loc, Type } from "#src/syntax.ts";
import { capabilityId, captureId, capturesAssignable, distinctCaptures, noAliases, normalize, sameType } from "#src/types/normalize.ts";
import { changed, dispatch } from "#src/syntax.ts";
import { describe, describeCapture } from "#src/types/describe.ts";
import { element, fail } from "#src/diagnostic.ts";
import { integerRange, integerTag } from "#src/types/integers.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { effectsAssignable } from "#src/effects/reference.ts";
import { mapChildTypes } from "#src/types/substitute.ts";
import { taggedFloat } from "#src/types/floats.ts";
import { withoutCaptures } from "#src/types/type-key.ts";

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

// A parameter that writes no captures takes an argument of any locality (writesNoCaptures), so only another such
// Parameter accepts everything it does.
const parameterAssignable = (relation: Relation, target: Type, source: Type): boolean =>
  // eslint-disable-next-line no-use-before-define -- a parameter's openness reads what its type captures
  (!writesNoCaptures(relation.aliases, target) || writesNoCaptures(relation.aliases, source)) && relation.assignable(target, source);

// A function type with its parameters named as another's, so the captures that name them compare by position.
const namedAs = (source: Extract<Type, { readonly kind: "function" }>, target: Extract<Type, { readonly kind: "function" }>): Extract<Type, { readonly kind: "function" }> => {
  const names = new Map(source.parameters.flatMap(({ name }, index): [string, string][] => {
    const other = target.parameters.at(index)?.name;
    return name === undefined || other === undefined || other === name ? [] : [[name, other]];
  }));
  // eslint-disable-next-line no-use-before-define -- renaming goes through capture substitution
  return names.size === 0 ? source : changed(source, { parameters: source.parameters.map((parameter, index) => ({ name: target.parameters.at(index)?.name ?? parameter.name, type: renamedValues(parameter.type, names) })), result: renamedValues(source.result, names) });
};

// A tag literal also inhabits the primitive its spelling fits.
const literalWidens = (value: string, target: Type): boolean => {
  if (target.kind !== "name") {return false;}
  const range = integerRange(target.name);
  if (range !== undefined) {
    const integer = integerTag(value);
    return integer !== undefined && range[0] <= integer && integer <= range[1];
  }
  if (taggedFloat(value, target.name) !== undefined) {return true;}
  // Every string tag is a String: a sequence of Unicode scalar values whose layout the target chooses.
  return target.name === "String";
};

// Whether a tag is the decimal spelling of a value of an integer type, so a case may test a value of that type for it.
const isIntegerValue = (value: string, target: Type): boolean => target.kind === "name" && integerRange(target.name) !== undefined && literalWidens(value, target);

// Two handler types implement the same cap instances, in any order.
const sameInstances = (aliases: Aliases, source: readonly CapabilityInstance[], target: readonly CapabilityInstance[]): boolean => {
  const sourceIds = new Set(source.map((instance) => capabilityId(aliases, instance)));
  const targetIds = new Set(target.map((instance) => capabilityId(aliases, instance)));
  return sourceIds.size === targetIds.size && [...sourceIds].every((id) => targetIds.has(id));
};

// A call or clause scope the checker opens (typing/parameters.ts).
const isScope = (capture: Capture): boolean => capture.kind === "scope";

// The scope the checker opens with the number.
const scopeCapture = (number: number): Capture => ({ kind: "scope", scope: number });

// Everything a type captures: the capability variables and the call and clause scopes its thunks and handlers are local to.
const capturesOf = (aliases: Aliases, type: Type): readonly Capture[] => {
  const normal = normalize(aliases, type);
  if (normal.kind === "thunk") {return [...normal.captures, ...capturesOf(aliases, normal.computation)];}
  if (normal.kind === "handler") {return normal.captures;}
  if (normal.kind === "tuple" || normal.kind === "union") {return [...(normal.captures ?? []), ...normal.items.flatMap((item) => capturesOf(aliases, item))];}
  if (normal.kind === "mu") {return [...(normal.captures ?? []), ...capturesOf(aliases, normal.body)];}
  return normal.kind === "return" ? capturesOf(aliases, normal.value) : [];
};

// Whether a parameter type writes no captures: it then takes an argument of any locality, and the function names what
// The parameter holds by its name (ltir.typ, 매개변수). A value type written `at {}` holds nothing; a thunk or handler
// Type always has a set, so an empty one writes none.
const writesNoCaptures = (aliases: Aliases, type: Type): boolean => capturesOf(aliases, type).length === 0
  && !(type.kind !== "thunk" && type.kind !== "handler" && "captures" in type && type.captures !== undefined);

// Each handler sees a source of its kind and a target of any kind, both normalized.
const assigning: Cases<NonUnion, (target: Type, relation: Relation) => boolean> = {
  // A tag value carries no data, so a tag without arguments widens to the same tag at any arguments, never the other way.
  // A tag's arguments name its type's identity apart from locality, so they compare without their capture sets.
  tag: (source) => (target, relation) => {
    if (target.kind !== "tag") {return (source.args ?? []).length === 0 && literalWidens(source.value, target);}
    const args = source.args ?? [];
    const targetArgs = target.args ?? [];
    return source.value === target.value && (args.length === 0 || (args.length === targetArgs.length
      && args.every((argument, index) => bothWays(relation, withoutCaptures(argument), withoutCaptures(element(targetArgs, index))))));
  },
  // How a target's type holds values depends on all its arguments say but where they live.
  name: (source) => (target, relation) => target.kind === "name" && source.name === target.name && source.args.length === target.args.length
    && source.args.every((argument, index) => bothWays(relation, withoutCaptures(argument), withoutCaptures(element(target.args, index)))),
  tuple: (source) => (target, relation) => target.kind === "tuple" && source.items.length === target.items.length
    && source.items.every((item, index) => relation.assignable(item, element(target.items, index))),
  // A recursive value may widen its locality: the types agree but for their capture sets, and the target's captures hold the source's.
  mu: (source) => (target, relation) => target.kind === "mu" && sameType(relation.aliases, withoutCaptures(source), withoutCaptures(target))
    && capturesAssignable(relation.aliases, capturesOf(relation.aliases, source), capturesOf(relation.aliases, target)),
  // A computation that cannot abort may stand where one that may abort is expected, not the other way.
  thunk: (source) => (target, relation) => target.kind === "thunk" && (target.aborts || !source.aborts || ["handler", "bundle"].includes(normalize(relation.aliases, source.computation).kind)) && effectsAssignable(relation.aliases, source.effects, target.effects)
    && relation.assignable(source.computation, target.computation)
    && capturesAssignable(relation.aliases, source.captures, target.captures),
  return: (source) => (target, relation) => target.kind === "return" && relation.assignable(source.value, target.value),
  function: (written) => (target, relation) => {
    if (target.kind !== "function" || (!target.aborts && written.aborts) || written.parameters.length !== target.parameters.length) {return false;}
    const source = namedAs(written, target);
    return effectsAssignable(relation.aliases, source.effects, target.effects)
      // Parameters are contravariant: the target's parameter must be assignable to the source's.
      && source.parameters.every((parameter, index) => parameterAssignable(relation, element(target.parameters, index).type, parameter.type))
      && relation.assignable(source.result, target.result);
  },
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

// Whether the source fits the target by the rule for their kinds, both normalized.
const fits = (aliases: Aliases, source: Type, target: Type): boolean => {
  if (source.kind === "name" && source.name === "!") {return true;}
  // eslint-disable-next-line no-use-before-define -- a type fits by its parts, which are asked the same way
  const relation: Relation = { aliases, assignable: (left, right) => assignable(aliases, left, right) };
  if (source.kind === "union") {return source.items.every((item) => relation.assignable(item, target));}
  if (target.kind === "union") {return target.items.some((item) => relation.assignable(source, item));}
  return dispatch(source, assigning)(target, relation);
};

// Every rule holds of a type and itself, so one type asked against itself needs none of them.
const assignable = (aliases: Aliases, sourceType: Type, targetType: Type): boolean => {
  const [source, target] = [normalize(aliases, sourceType), normalize(aliases, targetType)];
  return source === target || (aggregateCapturesAgree(aliases, source, target) && fits(aliases, source, target));
};

const operationAssignable = (aliases: Aliases, source: Extract<Type, { kind: "function" }>, target: Extract<Type, { kind: "function" }>): boolean => source.parameters.length === target.parameters.length
  && source.parameters.every((parameter, index) => bothWays({ aliases, assignable: (left, right) => assignable(aliases, left, right) }, parameter.type, element(target.parameters, index).type))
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
  if (normal.kind === "thunk") {return changed(normal, { captures: normal.captures.filter((capture) => !isScope(capture)), computation: freed(aliases, normal.computation) });}
  if (normal.kind === "tuple" || normal.kind === "union") {return changed(normal, { captures: normal.captures?.filter((capture) => !isScope(capture)), items: normal.items.map((item) => freed(aliases, item)) });}
  if (normal.kind === "mu") {return changed(normal, { captures: normal.captures?.filter((capture) => !isScope(capture)), body: freed(aliases, normal.body) });}
  if (normal.kind === "handler") {return changed(normal, { captures: normal.captures.filter((capture) => !isScope(capture)) });}
  return normal.kind === "return" ? changed(normal, { value: freed(aliases, normal.value) }) : normal;
};

// The type with each capture `replacements` names, by number (captureId), replaced by the captures it stands for: a
// Call's result at the caller's variables for the callee's formal ones, and at what its arguments hold for its
// Parameters. A function type's parameters bind their names inside it, so a replacement for one stops there.
// The type with each capture `replace` gives captures for replaced by them, and the others kept. A function type's
// Parameters bind their names inside it, so a capture of one is never replaced there.
const replaceCaptures = (aliases: Aliases, type: Type, replace: (capture: Capture) => readonly Capture[] | undefined): Type => {
  const visit = (current: Type, bound: Readonly<ReadonlySet<number>>): Type => {
    const inside = current.kind === "function" ? new Set([...bound, ...current.parameters.flatMap(({ name }) => name === undefined ? [] : [captureId(aliases, { kind: "variable", name })])]) : bound;
    const inner = mapChildTypes(current, (child) => visit(child, inside));
    if (!("captures" in inner) || inner.captures === undefined) {return inner;}
    const replaced = inner.captures.map((capture) => bound.has(captureId(aliases, capture)) ? undefined : replace(capture));
    if (replaced.every((captures) => captures === undefined)) {return inner;}
    return changed(inner, { captures: distinctCaptures(aliases, inner.captures.flatMap((capture, index) => replaced[index] ?? [capture])) });
  };
  return visit(type, new Set());
};

const substituteCaptures = (aliases: Aliases, type: Type, replacements: Readonly<ReadonlyMap<number, readonly Capture[]>>): Type =>
  replacements.size === 0 ? type : replaceCaptures(aliases, type, (capture) => replacements.get(captureId(aliases, capture)));

// The type with the values its captures name renamed, as a renaming of a term's values renames them in its written types.
const renamedValues = (type: Type, names: Readonly<ReadonlyMap<string, string>>): Type => substituteCaptures(noAliases, type, new Map([...names].map(([from, to]: readonly [string, string]): [number, readonly Capture[]] => [captureId(noAliases, { kind: "variable", name: from }), [{ kind: "variable", name: to }]])));

// The type with every function in it one that returns, to tell a fn! given for a fn from an ordinary mismatch.
const returning = (type: Type): Type => {
  const inner = mapChildTypes(type, returning);
  return inner.kind === "function" ? changed(inner, { aborts: false }) : inner;
};

const requireAssignable = (aliases: Aliases, found: Found, target: Type): void => {
  if (assignable(aliases, found.type, target)) {return;}
  const scope = scopesOf(aliases, found.type).at(0);
  if (scope !== undefined && assignable(aliases, freed(aliases, found.type), target)) {fail(found.loc, `${describe(found.type)} is local to the scope ${describeCapture(scope)} and cannot be returned or stored out of it; expected ${describe(target)}`);}
  if (assignable(aliases, returning(found.type), target)) {fail(found.loc, "this fn may abort, but a fn that returns is expected here");}
  fail(found.loc, `type mismatch: expected ${describe(target)}, found ${describe(found.type)}`);
};

// A cap instance fills a requirement for the same cap when its type arguments are no more local than the requirement's:
// A clause takes arguments of any locality, and its results, typed at the filling instance, then fit the requirement's.
const instanceFills = (aliases: Aliases, available: CapabilityInstance, required: CapabilityInstance): boolean =>
  capabilityId(aliases, available) === capabilityId(aliases, required)
  && (available.args ?? []).every((argument, index) => capturesAssignable(aliases, capturesOf(aliases, argument), capturesOf(aliases, element(required.args ?? [], index))));

export { atLocality, capabilityId, captureId, distinctCaptures, hasCapture, normalize, sameType } from "#src/types/normalize.ts";
export { abortsOf, assignable, capturesOf, isIntegerValue, isScope, scopeCapture, instanceFills, operationAssignable, renamedValues, replaceCaptures, requireAssignable, substituteCaptures, writesNoCaptures };
