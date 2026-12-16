import type { Allocation, EffectDemand } from "#src/effects/demand.ts";
import type { Capture, Comput, EffectReference, Loc, Type, Value } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import { abortsOf, atLocality, captureId, capturesOf, distinctCaptures, hasCapture, normalize } from "#src/types/equivalence.ts";
import { childrenOf, freeNames } from "#src/scope/traverse.ts";
import { describe, describeCapture } from "#src/types/describe.ts";
import type { Site } from "#src/typing/elaboration.ts";
import { allocatorCapture } from "#src/effects/demand.ts";
import { cellAllocation } from "#src/typing/allocation.ts";
import { fail } from "#src/diagnostic.ts";
import { nextScope } from "#src/typing/parameters.ts";
import { variableCapture } from "#src/syntax.ts";

// A handler clause may abort to its handler's result; the clause is a scope of its own, which anything that aborts is local to.
const enterClause = (context: CheckContext, result: Type): CheckContext => ({
  ...context,
  aborts: [...context.aborts, result],
  clauses: [...context.clauses, nextScope(context)],
  allowFunctionAbort: true,
  abortTargets: new Map([...context.abortTargets, [captureId(context.aliases, nextScope(context)), context.boundaries.length]]),
});

// Whether a term aborts to the clause around it; an abort inside a nested handler clause goes to that handler.
const abortsOut = (term: Value | Comput): boolean => term.kind === "abort" || (term.kind !== "handler" && childrenOf(term).some((child) => abortsOut(child.node)));

// The capability variables a handler uses from outside, and everything the values it holds are local to; the handler is local to their scopes.
const handlerCaptures = (expression: Comput, context: CheckContext): readonly Capture[] => {
  const free = freeNames(expression);
  const held = free.values.flatMap((name) => capturesOf(context.aliases, context.values.get(name) ?? { kind: "tuple", items: [], loc: expression.loc }));
  return distinctCaptures(context.aliases, [...free.capabilities.map((variable) => variableCapture(variable)).filter((capture) => context.capabilities.has(captureId(context.aliases, capture))), ...held]);
};

// A handler that captures anything is a cell built from the Alloc in scope, which it captures too; its clauses' demand
// Gains that Alloc's.
const handlerCell = (term: Comput, context: CheckContext, scene: { readonly loc: Loc; readonly demand: EffectDemand }): { readonly captures: readonly Capture[]; readonly allocator?: Allocation["allocator"]; readonly demand: EffectDemand } => {
  const { captured, allocator, demand } = cellAllocation(term, context, scene);
  return { captures: distinctCaptures(context.aliases, [...handlerCaptures(term, context), ...captured]), allocator, demand };
};

// A with is a scope: a thunk, handler or tuple that captured a capability variable it binds is local there, and the type of the with cannot mention it.
const requireOutOfScope = (type: Type, scene: { readonly opened: CheckContext; readonly outer: CheckContext; readonly loc: Loc }): void => {
  const leaked = capturesOf(scene.outer.aliases, type).find((capture) => scene.opened.capabilities.has(captureId(scene.outer.aliases, capture)) && !scene.outer.capabilities.has(captureId(scene.outer.aliases, capture)));
  if (leaked !== undefined) {fail(scene.loc, `${describe(type)} is local to the scope ${describeCapture(nextScope(scene.outer))} of capability '${describeCapture(leaked)}' and cannot be the result of the with that binds it`);}
};

// Whether a cap has an operation whose clause may abort, read after aliases expand.
const capabilityAborts = (environment: Environment, capability: string | undefined): boolean => capability !== undefined && environment.capabilities.get(capability)?.entries.some(({ type }) => abortsOf(environment.aliases, type)) === true;

// Whether performing through a cap may abort: one of its operations is fn!, or requires a cap that may abort, as
// Layout.region requires AllocError. A cap the program does not declare, such as a generic cap parameter, may.
const capabilityMayAbort = (environment: Environment, capability: string, seen: Readonly<ReadonlySet<string>> = new Set()): boolean => {
  const declared = environment.capabilities.get(capability);
  if (declared === undefined) {return true;}
  if (seen.has(capability)) {return false;}
  const operationEffects = (type: Type): readonly EffectReference[] => {
    const normal = normalize(environment.aliases, type);
    if (normal.kind === "forall") {return operationEffects(normal.body);}
    return normal.kind === "function" ? normal.effects : [];
  };
  return capabilityAborts(environment, capability) || declared.entries.some(({ type }) => operationEffects(type).some((effect) => capabilityMayAbort(environment, effect.capability, new Set([...seen, capability]))));
};

// Whether forcing a computation parameter of this thunk type may abort: only as its type says, since a caller's thunk
// That may abort where the parameter's type does not is rejected.
const forcedMayAbort = (aliases: CheckContext["aliases"], type: Type): boolean => abortsOf(aliases, type);

// Whether something local to the capture may abort: an enclosing clause it aborts to, or a capability variable of a cap
// With an aborting operation.
const captureAborts = (context: CheckContext, environment: Environment) => (capture: Capture): boolean => hasCapture(context.aliases, context.clauses, capture) || capabilityAborts(environment, context.capabilities.get(captureId(context.aliases, capture))?.capability);

const abortsIn = (type: Type, context: CheckContext, environment: Environment): boolean => abortsOf(environment.aliases, type, captureAborts(context, environment));

// The site of a clause, which may abort only when both its operation and the clause are fn!; abort elsewhere is an
// Error reported against the operation's name and what is not fn!.
const abortSite = (site: Site, aborts: { readonly operation: boolean; readonly clause: boolean }, name: string): Site => ({ ...site, context: { ...site.context, boundaries: [...site.context.boundaries, { marked: aborts.operation && aborts.clause, name, clause: true, unmarked: aborts.operation ? "clause" : "operation" }] } });

// The value types a handler holds from outside, which its clause may force.
const handlerHeld = (expression: Comput, context: CheckContext): readonly Type[] => freeNames(expression).values.flatMap((name) => context.values.get(name) ?? []);

interface Reach {
  readonly captured: readonly Capture[];
  readonly held: readonly Type[];
  readonly context: CheckContext;
  readonly environment: Environment;
}

// What a clause reaches through its effect set or a capability variable it captured that may abort.
const reachedAbort = (effects: readonly EffectReference[], scene: Reach): string | undefined => {
  const enclosing = scene.captured.find((capture) => hasCapture(scene.context.aliases, scene.context.clauses, capture));
  if (enclosing !== undefined) {return `holds a value that aborts to an enclosing clause (scope ${describeCapture(enclosing)})`;}
  const reached = [...effects.map((effect) => effect.capability), ...scene.captured.flatMap((capture) => scene.context.capabilities.get(captureId(scene.context.aliases, capture))?.capability ?? [])];
  const aborting = reached.find((capability) => capabilityAborts(scene.environment, capability));
  return aborting === undefined ? undefined : `cannot reach capability '${aborting}', which has an aborting operation`;
};

// A function that captures nothing and may abort only through caps the operation declares, such as an impl's method,
// Aborts only as the performer allows.
const abortsThroughDeclared = (type: Type, declared: readonly string[], environment: Environment): boolean => {
  if (type.kind !== "thunk" || type.captures.length > 0) {return false;}
  const computation = type.computation.kind === "forall" ? type.computation.body : type.computation;
  if (computation.kind !== "function") {return false;}
  return [...type.effects, ...computation.effects].every(({ capability }) => !capabilityAborts(environment, capability) || declared.includes(capability));
};

// A clause of an operation that is not fn! cannot abort, so it reaches no aborting cap and holds no value that may abort,
// Except through the caps the operation declares, which abort to the performer's with.
const requireNonAborting = (effects: readonly EffectReference[], scene: Reach & { readonly aborts: { readonly operation: boolean; readonly clause: boolean }; readonly name: string; readonly loc: Loc; readonly declared: readonly string[] }): void => {
  if (scene.aborts.operation && scene.aborts.clause) {return;}
  const held = scene.held.find((type) => abortsIn(type, scene.context, scene.environment) && !abortsThroughDeclared(type, scene.declared, scene.environment));
  const reason = reachedAbort(effects, scene) ?? (held === undefined ? undefined : `holds a value of type ${describe(held)} that may abort`);
  if (reason !== undefined) {fail(scene.loc, `the clause of ${scene.name} ${reason}, but the ${scene.aborts.operation ? "clause" : "operation"} is not fn!`);}
};

// Why an argument of an operation that is not fn! may abort: it aborts to an enclosing clause, captures a capability variable of a cap with an fn! operation, or holds a thunk! or fn!.
const abortingReason = (types: readonly Type[], context: CheckContext, environment: Environment): string | undefined => {
  const captured = types.flatMap((type) => capturesOf(environment.aliases, type));
  const enclosing = captured.find((capture) => hasCapture(context.aliases, context.clauses, capture));
  const variable = captured.find((capture) => capabilityAborts(environment, context.capabilities.get(captureId(context.aliases, capture))?.capability));
  const aborting = types.find((type) => abortsIn(type, context, environment));
  if (enclosing !== undefined) {return `a thunk that aborts to an enclosing clause (scope ${describeCapture(enclosing)})`;}
  if (variable !== undefined) {return `a thunk that captures capability variable '${describeCapture(variable)}', whose cap has an fn! operation`;}
  return aborting === undefined ? undefined : `a value of type ${describe(aborting)} that may abort`;
};

// What a perform resumes with: a clause may hand back one of its arguments, so the result is local to the join of what
// The handler holds (`held`) and the arguments' localities (ltir.typ perform).
const resumedAt = (aliases: CheckContext["aliases"], result: Type, scene: { readonly held: readonly Capture[]; readonly arguments: readonly Type[] }): Type =>
  atLocality(aliases, result, distinctCaptures(aliases, [...scene.held, ...scene.arguments.flatMap((type) => capturesOf(aliases, type))]));

export { abortSite, abortsOut, capabilityAborts, captureAborts, capabilityMayAbort, enterClause, forcedMayAbort, handlerCaptures, handlerCell, handlerHeld, requireNonAborting, requireOutOfScope, resumedAt };

// Targets record how many boundaries surround their with; only later boundaries are crossed.
export const requireAbortPath = (context: CheckContext, targets: readonly Capture[], scene: { readonly loc: Loc; readonly action: string }): void => {
  const { loc, action } = scene;
  // The Alloc a cell captures to be built has no operation that aborts, so nothing aborts to it.
  const depths = targets.filter((target) => !hasCapture(context.aliases, [allocatorCapture(loc)], target)).map((target) => context.abortTargets.get(captureId(context.aliases, target)) ?? 0);
  const boundary = context.boundaries.slice(depths.length === 0 ? 0 : Math.min(...depths)).findLast((candidate) => !candidate.marked);
  if (boundary === undefined) {return;}
  if (boundary.clause) {
    if (action === "abort") {fail(loc, `abort is not allowed in the clause of ${boundary.name}: the ${boundary.unmarked ?? "operation"} is not fn!`);}
    fail(loc, `the clause of ${boundary.name} ${action}, but the ${boundary.unmarked ?? "operation"} is not fn!`);
  }
  fail(loc, `the body of ${boundary.name} ${action}, but the function is not fn!`);
};

// An operation that is not fn! cannot take an argument that may abort.
export const requireNonAbortingArguments = (scene: { readonly operation: string; readonly target: Capture; readonly aborts: boolean; readonly types: readonly Type[]; readonly loc: Loc }, context: CheckContext, environment: Environment): void => {
  if (scene.aborts) {
    const held = scene.types.filter((type) => abortsIn(type, context, environment)).flatMap((type) => capturesOf(environment.aliases, type));
    requireAbortPath(context, [scene.target, ...held], { loc: scene.loc, action: "performs an fn! operation" });
    return;
  }
  const reason = abortingReason(scene.types, context, environment);
  if (reason !== undefined) {fail(scene.loc, `operation '${scene.operation}' is not fn!, but its argument is ${reason}`);}
};

export const requireAbortingCall = (context: CheckContext, environment: Environment, scene: { readonly aborts: boolean; readonly held: Type | undefined; readonly arguments: readonly Type[]; readonly effects: readonly EffectReference[]; readonly variable: (effect: Readonly<EffectReference>) => Capture; readonly loc: Loc; readonly action?: string }): void => {
  if (!scene.aborts) {return;}
  const held = scene.held === undefined ? [] : capturesOf(context.aliases, scene.held);
  const argumentsHeld = scene.arguments.filter((type) => abortsIn(type, context, environment)).flatMap((type) => capturesOf(context.aliases, type));
  const effects = scene.effects.filter(({ capability }) => capabilityAborts(environment, capability)).map((effect) => scene.variable(effect));
  requireAbortPath(context, [...held, ...argumentsHeld, ...effects], { loc: scene.loc, action: scene.action ?? "calls an fn! function" });
};
