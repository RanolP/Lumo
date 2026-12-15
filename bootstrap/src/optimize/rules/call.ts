import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import { Encoder, emptyScope } from "#src/optimize/encode.ts";
import type { FunctionDeclaration, Type } from "#src/syntax.ts";
import type { Graph, Of, Program } from "#src/optimize/rules/graph.ts";
import { add, boundChild, firstOf, letChain, nodesOf, sourceOf } from "#src/optimize/rules/graph.ts";
import { childPart, nodeChildren, nodeReferences, nowhere } from "#src/optimize/language.ts";
import type { OptNode } from "#src/optimize/language.ts";
import { buildsCell } from "#src/optimize/rules/capture.ts";
import { hole } from "#src/optimize/decode.ts";
import { substitute } from "#src/types/substitute.ts";

// Force (thunk m) ⇒ m, for a thunk that captures nothing, so building it allocated nothing.
const betaForce = (graph: Graph, node: Readonly<OptNode>, ambient: Readonly<ReadonlySet<string>>): AppliedId | undefined => {
  if (node.source.kind !== "force") { return undefined; }
  const value = nodeChildren(node).at(0);
  if (value === undefined || buildsCell(graph, value, ambient)) { return undefined; }
  const thunk = nodesOf(graph, value).find((candidate) => candidate.source.kind === "thunk");
  return thunk === undefined ? undefined : nodeChildren(thunk).at(0);
};

// A function computation that can stand in for its body once its parameters are let-bound: no type parameters, no
// Named effects and no abort, so a call hands it nothing but its arguments.
const plainFunction = (node: Readonly<OptNode>): Of<"function"> | undefined => {
  const source = sourceOf(node, "function");
  return source !== undefined && !source.aborts && source.typeParameters.length === 0 && source.effects.every((effect) => effect.name === undefined) ? source : undefined;
};

// Whether a computation can abort to the with around it: an abort outside any handler written inside it. A clause need
// Not say fn! to abort (with.lmir), so its body is searched.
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

// Call (fn (p: T) := m)(v) ⇒ let p = return (v : T) in (m : result).
const applyFunction = (graph: Graph, callee: Readonly<OptNode>, values: readonly AppliedId[]): AppliedId | undefined => {
  const source = plainFunction(callee);
  const body = boundChild(callee.parts.at(0));
  if (source === undefined || body === undefined || body.slots.length !== source.parameters.length || values.length !== source.parameters.length || mayAbort(graph, body.child)) { return undefined; }
  const result = add(graph, { kind: "assertComput", value: hole(nowhere), type: source.result, loc: nowhere }, { parts: [childPart(body.child)] });
  return letChain(graph, source.parameters.map((parameter, index) => ({ slot: body.slots.at(index) ?? parameter.name, hint: parameter.name, value: values.at(index) ?? body.child, type: parameter.type })), result);
};

const betaCall = (graph: Graph, node: Readonly<OptNode>): AppliedId | undefined => {
  const call = sourceOf(node, "call");
  if (call === undefined || call.callee.kind === "name" || call.typeArguments.length > 0 || call.capabilityArguments.length > 0) { return undefined; }
  const callee = nodeChildren(node).at(0);
  return callee === undefined ? undefined : firstOf(nodesOf(graph, callee), (candidate) => applyFunction(graph, candidate, nodeChildren(node).slice(1)));
};

// The caller's capability variables each handed effect of the call renames, or undefined when one is handed by a
// Written form other than its own.
const handedCapabilities = (node: Readonly<OptNode>, call: Of<"call">): ReadonlyMap<string, Slot> | undefined => {
  const references = nodeReferences(node);
  const handed = new Map<string, Slot>();
  for (const [index, argument] of call.capabilityArguments.entries()) {
    if (node.slotted.at(index) === true) { handed.set(argument.name, references.at(handed.size) ?? argument.name); }
    else if (argument.capability !== argument.name) { return undefined; }
  }
  return handed;
};

// The callee's type parameters as the call instantiates them.
const substitutionsOf = (callee: Readonly<FunctionDeclaration>, call: Readonly<Of<"call">>): ReadonlyMap<string, Type> => new Map(callee.typeParameters.flatMap((parameter, index) => call.typeArguments.slice(index, index + 1).map((type) => [parameter.name, type] as const)));

// The callee's body for the call: parameters let-bound to the arguments, type arguments substituted and handed
// Capabilities renamed to the caller's variables.
const inlined = (graph: Graph, node: Readonly<OptNode>, scene: { readonly callee: Readonly<FunctionDeclaration>; readonly call: Readonly<Of<"call">>; readonly handed: Readonly<ReadonlyMap<string, Slot>> }): AppliedId => {
  const { callee, call, handed } = scene;
  const substitutions = substitutionsOf(callee, call);
  const mapType = (type: Readonly<Type>): Type => substitute(type, substitutions);
  const parameters = callee.parameters.map((parameter) => Symbol(parameter.name));
  const value = new Map(callee.parameters.flatMap((parameter, index) => parameters.slice(index, index + 1).map((slot) => [parameter.name, slot] as const)));
  const body = new Encoder(graph, { mapType, handed }).term(callee.body, { ...emptyScope, value });
  const result = add(graph, { kind: "assertComput", value: hole(nowhere), type: mapType(callee.result), loc: nowhere }, { parts: [childPart(body)] });
  const values = nodeChildren(node);
  return letChain(graph, callee.parameters.map((parameter, index) => ({ slot: parameters.at(index) ?? parameter.name, hint: parameter.name, value: values.at(index) ?? body, type: mapType(parameter.type) })), result);
};

// A perform by a handed variable returns at the locality of what the handler holds, where the call returned what the
// Callee's signature writes; the two agree only when the result has nowhere to hold a locality.
const keepsResultType = (program: Program, { callee, call, handed }: { readonly callee: Readonly<FunctionDeclaration>; readonly call: Readonly<Of<"call">>; readonly handed: Readonly<ReadonlyMap<string, Slot>> }): boolean => {
  if (handed.size === 0) { return true; }
  const substitutions = substitutionsOf(callee, call);
  return !program.holdsLocality(substitute(callee.result, substitutions));
};

// A callee that may abort is inlined only where each cap it aborts through is a handler variable the caller hands it,
// So its aborts still end the with that installed that handler, now in the same body (ltir.typ, 최적화).
const abortsToHanded = (program: Program, callee: Readonly<FunctionDeclaration>, handed: Readonly<ReadonlyMap<string, Slot>>): boolean => {
  if (!callee.aborts) { return true; }
  return program.abortingEffects(callee.name)?.every((written) => handed.has(written)) === true;
};

// R2: a call of a small global function outside any recursive cycle ⇒ its body.
const inlineCall = (graph: Graph, node: Readonly<OptNode>, program: Program): AppliedId | undefined => {
  const call = sourceOf(node, "call");
  if (call?.callee.kind !== "name" || node.slotted.at(call.capabilityArguments.length) === true) { return undefined; }
  const callee = program.inlinable(call.callee.name);
  if (callee?.typeParameters.length !== call.typeArguments.length) { return undefined; }
  const handed = call.capabilityArguments.length === 0 || program.handable(call.callee.name) ? handedCapabilities(node, call) : undefined;
  return handed === undefined || !keepsResultType(program, { callee, call, handed }) || !abortsToHanded(program, callee, handed) ? undefined : inlined(graph, node, { callee, call, handed });
};

export { betaCall, betaForce, inlineCall, mayAbort, plainFunction };
