import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import { Encoder, effectsScope, emptyScope } from "#src/optimize/encode.ts";
import type { FunctionDeclaration, Type } from "#src/syntax.ts";
import type { Graph, Of, Program } from "#src/optimize/rules/graph.ts";
import type { Labeled, Resolve } from "#src/optimize/type-labels.ts";
import { add, boundChild, firstOf, letChain, nodesOf, sourceOf } from "#src/optimize/rules/graph.ts";
import { childPart, nodeChildren, nodeReferences, nodeTypeReferences, nowhere, typePart } from "#src/optimize/language.ts";
import { labelSlots, labeledType, namesResolve, scopeResolve } from "#src/optimize/type-labels.ts";
import type { OptNode } from "#src/optimize/language.ts";
import { buildsCell } from "#src/optimize/rules/capture.ts";
import { hole } from "#src/optimize/decode.ts";
import { isAllocator } from "#src/effects/demand.ts";
import { substitute } from "#src/types/substitute.ts";

// Force (thunk m) ⇒ m, for a thunk that captures nothing, so building it allocated nothing.
const betaForce = (graph: Graph, node: Readonly<OptNode>): AppliedId | undefined => {
  if (node.source.kind !== "force") { return undefined; }
  const value = nodeChildren(node).at(0);
  if (value === undefined || buildsCell(graph, value)) { return undefined; }
  const thunk = nodesOf(graph, value).find((candidate) => candidate.source.kind === "thunk");
  return thunk === undefined ? undefined : nodeChildren(thunk).at(0);
};

// A function computation that can stand in for its body once its parameters are let-bound and its effects renamed to
// What the call hands: no type parameters and no abort.
const plainFunction = (node: Readonly<OptNode>): Of<"function"> | undefined => {
  const source = sourceOf(node, "function");
  return source !== undefined && !source.aborts && source.typeParameters.length === 0 ? source : undefined;
};

// Whether a computation can abort to the with around it: an abort outside any handler written inside it.
const mayAbort = (graph: Graph, applied: AppliedId): boolean => {
  const seen = new Set<number>();
  const visit = (current: AppliedId): boolean => {
    const { id } = graph.findApplied(current);
    if (seen.has(id)) { return false; }
    seen.add(id);
    return nodesOf(graph, current).some((node) => node.source.kind === "abort" || (node.source.kind !== "handler" && nodeChildren(node).some((child) => visit(child))));
  };
  return visit(applied);
};

// The two as a pair, when both are there.
const pairOf = <Left, Right>(left: Left | undefined, right: Right | undefined): readonly (readonly [Left, Right])[] => left === undefined || right === undefined ? [] : [[left, right]];

// The function's body with each effect it binds renamed to the slot the call hands that effect; undefined when two
// Would become one, which a slot map cannot say.
const renamedBody = (callee: Readonly<OptNode>, handed: readonly Slot[]): { readonly body: AppliedId; readonly binders: readonly Slot[]; readonly parameters: readonly Slot[] } | undefined => {
  const bound = boundChild(callee.parts.at(callee.slotted.filter(Boolean).length));
  if (callee.source.kind !== "function" || bound === undefined) { return undefined; }
  // The effects the function binds, by their index among its effects, each renamed from the slot that binds it.
  const fresh = callee.source.effects.flatMap((_effect, index) => callee.slotted.at(index) === true ? [] : [index]);
  const rename = new Map(fresh.flatMap((effect, position) => pairOf(bound.slots.at(position), handed.at(effect))));
  const slots = bound.child.slots.mapValues((slot) => rename.get(slot) ?? slot);
  const bijective = rename.size === fresh.length && slots.values().size === bound.child.slots.values().size;
  return bijective ? { body: { id: bound.child.id, slots }, binders: bound.slots.map((slot) => rename.get(slot) ?? slot), parameters: bound.slots.slice(fresh.length) } : undefined;
};

// The computation ascribed the labeled type.
const ascribed = (graph: Graph, body: AppliedId, type: Labeled): AppliedId => add(graph, { kind: "assertComput", value: hole(nowhere), type: type.type, loc: nowhere }, { parts: [childPart(body), ...type.references.map((slot) => typePart(slot))] });

const labeledIn = (type: Type | undefined, resolve: Resolve): Labeled | undefined => type === undefined ? undefined : labeledType(type, resolve);

// Call (fn (p: T) := m)(v) ⇒ let p = return (v : T) in (m : result), its effects renamed to the call's.
const applyFunction = (graph: Graph, callee: Readonly<OptNode>, call: { readonly handed: readonly Slot[]; readonly values: readonly AppliedId[]; readonly program: Program }): AppliedId | undefined => {
  const source = plainFunction(callee);
  const renamed = source === undefined ? undefined : renamedBody(callee, call.handed);
  if (source === undefined || renamed === undefined || renamed.parameters.length !== source.parameters.length || call.values.length !== source.parameters.length || mayAbort(graph, renamed.body)) { return undefined; }
  // The function's types name its own binders, renamed as its body is, and its type references.
  const names = namesResolve(labelSlots(nodeTypeReferences(callee), renamed.binders));
  const result = ascribed(graph, renamed.body, labeledType(source.result, names));
  return letChain(graph, source.parameters.map((parameter, index) => ({ slot: renamed.parameters.at(index) ?? parameter.name, hint: parameter.name, value: call.values.at(index) ?? renamed.body, type: labeledIn(call.program.argumentType(parameter.type), names) })), result);
};

// A call of a function written in place hands each of its effects a slot; one through a forced callee hands none.
const betaCall = (graph: Graph, node: Readonly<OptNode>, program: Program): AppliedId | undefined => {
  const call = sourceOf(node, "call");
  if (call === undefined || call.callee.kind === "name" || call.typeArguments.length > 0 || (node.caps === undefined && call.capabilityArguments.length > 0)) { return undefined; }
  const children = nodeChildren(node);
  const callee = children.at(0);
  const handed = node.caps === undefined ? [] : nodeReferences(node);
  return callee === undefined ? undefined : firstOf(nodesOf(graph, callee), (candidate) => (node.caps === undefined && sourceOf(candidate, "function")?.effects.length !== 0) ? undefined : applyFunction(graph, candidate, { handed, values: children.slice(1), program }));
};

// The callee's type parameters as the call instantiates them.
const substitutionsOf = (callee: Readonly<FunctionDeclaration>, call: Readonly<Of<"call">>): ReadonlyMap<string, Type> => new Map(callee.typeParameters.flatMap((parameter, index) => call.typeArguments.slice(index, index + 1).map((type) => [parameter.name, type] as const)));

// The callee's body for the call: parameters let-bound to the arguments, type arguments substituted and each effect
// The variable the call hands it, by the variable the callee's body names it by.
const inlined = (graph: Graph, node: Readonly<OptNode>, scene: { readonly callee: Readonly<FunctionDeclaration>; readonly call: Readonly<Of<"call">>; readonly program: Program }): AppliedId => {
  const { callee, call, program } = scene;
  const substitutions = substitutionsOf(callee, call);
  const mapType = (type: Readonly<Type>): Type => substitute(type, substitutions);
  const parameters = callee.parameters.map((parameter) => Symbol(parameter.name));
  // The type arguments keep the call's labels, which name its type references wherever the callee's types take them.
  const value = new Map([...labelSlots(nodeTypeReferences(node)), ...callee.parameters.flatMap((parameter, index) => pairOf(parameter.name, parameters.at(index)))]);
  const scope = effectsScope({ ...emptyScope, value }, callee.effects.flatMap((effect, index) => pairOf(effect.args === undefined ? effect : { ...effect, args: effect.args.map(mapType) }, nodeReferences(node).at(index))));
  const body = new Encoder(graph, { ...program.encoding, mapType }).term(callee.body, scope);
  const result = ascribed(graph, body, labeledType(mapType(callee.result), scopeResolve(scope)));
  return letChain(graph, callee.parameters.map((parameter, index) => ({ slot: parameters.at(index) ?? parameter.name, hint: parameter.name, value: nodeChildren(node).at(index) ?? body, type: labeledIn(program.argumentType(mapType(parameter.type)), scopeResolve(scope)) })), result);
};

// A perform through a variable the call hands by name returns at the locality of what that handler holds, where the
// Call returned what the callee's signature writes; the two agree only when the result has nowhere to hold a locality.
const keepsResultType = (program: Program, node: Readonly<OptNode>, { callee, call }: { readonly callee: Readonly<FunctionDeclaration>; readonly call: Readonly<Of<"call">> }): boolean => {
  if ((node.caps ?? []).every((cap) => cap.implicit)) { return true; }
  return !program.holdsLocality(substitute(callee.result, substitutionsOf(callee, call)));
};

// A cell the body builds takes the variable the name Alloc is where it is built, so the call must hand the callee's
// Alloc implicitly for the inlined cells to take the same one.
const keepsAllocator = (program: Program, node: Readonly<OptNode>, callee: Readonly<FunctionDeclaration>): boolean => (node.caps ?? []).every((cap) => cap.implicit || cap.name !== undefined || !isAllocator(cap.instance)) || !program.buildsCells(callee.name);

// R2: a call of a small global function outside any recursive cycle ⇒ its body.
const inlineCall = (graph: Graph, node: Readonly<OptNode>, program: Program): AppliedId | undefined => {
  const call = sourceOf(node, "call");
  if (call?.callee.kind !== "name" || node.caps === undefined) { return undefined; }
  const callee = program.inlinable(call.callee.name);
  if (callee?.typeParameters.length !== call.typeArguments.length || !program.explicit(callee.name)) { return undefined; }
  return keepsResultType(program, node, { callee, call }) && keepsAllocator(program, node, callee) ? inlined(graph, node, { callee, call, program }) : undefined;
};

export { betaCall, betaForce, inlineCall, mayAbort, plainFunction };
