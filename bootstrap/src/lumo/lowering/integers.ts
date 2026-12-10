import type { Argument, Binding, ElaboratedFunction, ElaboratedModule, Expression } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityArgument, EffectReference, Loc } from "#src/syntax.ts";
import { CaptureAnalysis, containsCell, isRecursive, patternBindings, wraps } from "#src/lumo/lowering/captures.ts";
import { abortEffect, operationEffect, operationEffects } from "#src/lumo/lowering/capabilities.ts";
import { allocEffect, lowerType, runtimeEffects } from "#src/lumo/lowering/signatures.ts";
import { callerEffects, chosenEffects, implEffects, unmetInBlock } from "#src/lumo/lowering/resolutions.ts";
import { fail, unreachable } from "#src/diagnostic.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";
import { substituteEffects } from "#src/types/substitute.ts";

type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
// A requirement as its callers' callers see it: the name it is passed by belongs to the declaring function.
const withoutName = (effect: EffectReference): EffectReference => ({ kind: "capability", loc: effect.loc, capability: effect.capability, ...effect.args === undefined ? {} : { args: effect.args } });
interface RuntimeScope {
  readonly module: ElaboratedModule;
  readonly effects: Requirements;
}

const children = (expression: Expression): readonly Expression[] => {
  switch (expression.kind) {
    case "closure": { return [expression.body]; }
    case "assign": case "abort": { return [expression.value]; }
    case "call": { return [expression.callee, ...expression.arguments.map((argument) => argument.expression)]; }
    case "tuple": case "variant": { return expression.fields.map((field) => field.expression); }
    case "block": { return [...expression.statements.map((statement) => statement.kind === "let" ? statement.value : statement.expression), ...(expression.result === undefined ? [] : [expression.result])]; }
    case "match": { return [expression.subject, ...expression.arms.map((arm) => arm.body)]; }
    case "integer": case "string": case "unit": case "reference": { return []; }
    default: { return unreachable(expression); }
  }
};

const referenced = (expression: Expression): readonly Binding[] => expression.kind === "reference" ? [expression.binding] : children(expression).flatMap((child) => referenced(child));
// The values of a block's lets that its result reaches, directly or through later lets: `{ let ys = List.cons(x, xs); ys }`
// Returns what the cons holds.
const reachedLets = (block: Extract<Expression, { readonly kind: "block" }>, result: Expression): readonly Expression[] => {
  const reached = new Set(referenced(result));
  return block.statements.toReversed().flatMap((statement) => {
    if (statement.kind !== "let" || !reached.has(statement.binding) || !containsCell(statement.binding.type)) { return []; }
    for (const binding of referenced(statement.value)) { reached.add(binding); }
    return [statement.value];
  });
};
// An arm that returns what its pattern bound returns what the match's subject holds, as a mut call's threaded result does.
const returnsBound = (arm: Extract<Expression, { readonly kind: "match" }>["arms"][number]): boolean => {
  const bound = new Set(patternBindings(arm.pattern));
  return referenced(arm.body).some((binding) => bound.has(binding));
};
const isAlloc = (effect: EffectReference): boolean => effect.capability === allocEffect(effect.loc).capability;


// A generic callee's requirements at the call's type arguments.
const instantiated = (call: Extract<Expression, { readonly kind: "call" }>, required: readonly EffectReference[]): readonly EffectReference[] => {
  const { callee } = call;
  const parameters = callee.kind === "reference" && callee.binding.type.kind === "function" ? callee.binding.type.typeParameters : [];
  return parameters.length === 0 ? required : substituteEffects(required, new Map(parameters.map((parameter, index) => [parameter.name, lowerType(call.typeArguments[index] ?? parameter, call.loc)])));
};
// What a call requires: a generic function's requirements at the call's type arguments, or the cap instance it performs
// With the caps its operation requires, as concat requires Alloc and AllocError.
const calleeEffects = (call: Extract<Expression, { readonly kind: "call" }>, effects: Requirements): readonly EffectReference[] => {
  const { callee } = call;
  if (callee.kind === "reference" && callee.binding.kind === "function") { return instantiated(call, effects.get(callee.binding) ?? []); }
  if (callee.kind === "reference" && callee.binding.kind === "operation") {
    const { capability, type } = callee.binding;
    const performed = operationEffect(callee.binding, call.typeArguments, callee.loc);
    return capability === undefined || type.kind !== "function" ? [performed] : [performed, ...operationEffects(capability, type.effects, callee.loc)];
  }
  if (callee.kind === "closure") { return []; }
  return callee.type.kind === "box" ? [] : runtimeEffects(callee.loc);
};

const boxedSlots = (expression: Expression): readonly Argument[] => {
  if (expression.kind === "variant" || expression.kind === "tuple") { return expression.fields; }
  if (expression.kind === "call") { return expression.arguments; }
  return expression.kind === "block" ? expression.statements.flatMap((statement) => statement.kind === "let" ? [{ slotType: statement.binding.type, slotMode: statement.slotMode, expression: statement.value }] : []) : [];
};
// A function named in a box slot, or wrapped in a closure for a fn parameter, captures what it requires; a computation
// Parameter named in a box slot is forced by a thunk that holds it. A thunk that holds anything is a cell built from Alloc.
const heldByThunk = (expression: Extract<Expression, { readonly kind: "reference" }>, effects: Requirements): readonly EffectReference[] => {
  const required = effects.get(expression.binding) ?? [];
  const holds = expression.binding.kind === "function" ? required.length > 0 : expression.mode === "computation";
  return holds ? [...required, allocEffect(expression.loc)] : [];
};
const boxedReferences = (expression: Expression, effects: Requirements): readonly EffectReference[] => boxedSlots(expression).flatMap((slot) => (slot.slotType.kind === "box" || wraps(slot)) && slot.expression.kind === "reference" ? heldByThunk(slot.expression, effects) : []);
// A variant of a recursive enum with fields, and a closure that holds a value or performs a cap, build a heap cell from
// Alloc; `nested` is what the closure's body requires.
const builtCells = (expression: Expression, nested: readonly EffectReference[]): readonly EffectReference[] => {
  const rolled = expression.kind === "variant" && expression.fields.length > 0 && expression.type.kind === "enum" && isRecursive(expression.type.definition);
  const captured = expression.kind === "closure" && (CaptureAnalysis.held(expression).length > 0 || nested.length > 0);
  return rolled || captured ? [allocEffect(expression.loc)] : [];
};

type Required = (body: Expression) => readonly EffectReference[];
// An impl written in a with runs its fns as the with's clauses, which take what they require from the with's function.
// A handler that holds a value from around it is a cell built from Alloc (ltir.typ 셀 할당).
const clauseEffects = (resolution: NonNullable<Extract<Expression, { readonly kind: "block" }>["chosen"]>[number], loc: Loc, required: Required): readonly EffectReference[] => {
  const methods = resolution.impl.inline ?? [];
  const clauses = methods.flatMap((method) => required(method.body));
  return [...clauses, ...methods.some((method) => CaptureAnalysis.held(method).length > 0) ? [allocEffect(loc)] : []];
};
const inlineEffects = (expression: Extract<Expression, { readonly kind: "block" }>, required: Required): readonly EffectReference[] => (expression.chosen ?? []).flatMap((resolution) => clauseEffects(resolution, expression.loc, required));
// A with's block that changes places hands their old values to the handler that aborts it, which holds them in a cell.
const carriedCells = (expression: Extract<Expression, { readonly kind: "block" }>): readonly EffectReference[] => (expression.carried?.length ?? 0) > 0 ? [allocEffect(expression.loc)] : [];
const ownEffects = (expression: Expression, effects: Requirements, required: Required): readonly EffectReference[] => {
  if (expression.kind === "abort") { return expression.direct ? [] : [abortEffect(expression)]; }
  if (expression.kind === "call") { return [...callerEffects(expression, calleeEffects(expression, effects), effects), ...boxedReferences(expression, effects)]; }
  if (expression.kind === "block") { return [...chosenEffects(expression, effects), ...inlineEffects(expression, required), ...carriedCells(expression), ...boxedReferences(expression, effects)]; }
  return boxedReferences(expression, effects);
};

const callCaptures = (expression: Extract<Expression, { readonly kind: "call" }>, scope: RuntimeScope, recursion: { readonly active: Readonly<ReadonlySet<Binding>>; readonly visit: (body: Expression, active: Readonly<ReadonlySet<Binding>>) => readonly EffectReference[] }): readonly EffectReference[] => {
  const { callee } = expression;
  const fn = callee.kind === "reference" ? scope.module.functions.find((candidate) => candidate.binding === callee.binding) : undefined;
  if (!containsCell(expression.type)) { return []; }
  // The result may be an argument handed back, as an impl's clause may return one, so it holds what its arguments hold,
  // Or a cell an impl the call builds makes from the Alloc it takes. An imported function's body is not here, so its
  // Result may hold a cell from any Alloc it requires.
  const handedBack = expression.arguments.flatMap((argument) => containsCell(argument.slotType) ? recursion.visit(argument.expression, recursion.active) : []);
  const builtByImpls = implEffects(expression, scope.effects).filter((effect) => isAlloc(effect));
  const builtByImported = callee.kind === "reference" && scope.module.imported.includes(callee.binding) ? instantiated(expression, scope.effects.get(callee.binding) ?? []).filter((effect) => isAlloc(effect)).map((effect) => withoutName(effect)) : [];
  return [...fn !== undefined && !recursion.active.has(fn.binding) ? instantiated(expression, recursion.visit(fn.body, new Set([...recursion.active, fn.binding]))) : [], ...handedBack, ...builtByImpls, ...builtByImported];
};


export const runtimeKey = (effect: EffectReference): string => capabilityKey(new Map(), effect);
export const runtimeName = (effect: EffectReference, reserved: readonly string[]): string => {
  const fresh = (name: string): string => reserved.includes(name) ? fresh(`${name}$`) : name;
  return fresh(`runtime${effect.capability}${effect.args?.map((type) => type.kind === "name" ? type.name : "").join("") ?? ""}`);
};
export const effectSet = (effects: readonly EffectReference[]): readonly EffectReference[] => [...new Map(effects.map((effect) => [runtimeKey(effect), effect])).values()];

export const requiredEffects = (expression: Expression, effects: Requirements): readonly EffectReference[] => {
  const inner = children(expression).flatMap((child) => requiredEffects(child, effects));
  const nested = expression.kind === "block" ? unmetInBlock(expression, inner) : inner;
  return [...ownEffects(expression, effects, (body) => requiredEffects(body, effects)), ...nested, ...builtCells(expression, nested)];
};

// Only returned closures carry runtime locality; evaluating an integer computation does not.
export const runtimeCaptures = (expression: Expression, scope: RuntimeScope, active: Readonly<ReadonlySet<Binding>> = new Set()): readonly EffectReference[] => {
  const visit = (node: Expression): readonly EffectReference[] => runtimeCaptures(node, scope, active);
  switch (expression.kind) {
    // A closure holds what its body requires, and the Alloc it is built from when it holds anything.
    case "closure": { return [...requiredEffects(expression.body, scope.effects), ...builtCells(expression, requiredEffects(expression.body, scope.effects))]; }
    case "reference": { return heldByThunk(expression, scope.effects); }
    case "tuple": case "variant": { return [...expression.fields.flatMap((field) => containsCell(field.slotType) ? visit(field.expression) : []), ...builtCells(expression, [])]; }
    case "block": { return expression.result === undefined ? [] : [expression.result, ...reachedLets(expression, expression.result)].flatMap((node) => visit(node)); }
    case "match": { return expression.arms.flatMap((arm) => [arm.body, ...returnsBound(arm) && containsCell(expression.subject.type) ? [expression.subject] : []]).flatMap((node) => visit(node)); }
    case "call": { return callCaptures(expression, scope, { active, visit: (body, next) => runtimeCaptures(body, scope, next) }); }
    case "integer": case "string": case "unit": case "assign": case "abort": { return []; }
    default: { return unreachable(expression); }
  }
};

// What the closures a value is made of hold: a closure holds the requirements of the function it is made in, by that
// Function's names, never a handler a with or a call builds around it.
export const closureCaptures = (expression: Expression, scope: RuntimeScope): readonly EffectReference[] => {
  const visit = (node: Expression): readonly EffectReference[] => closureCaptures(node, scope);
  switch (expression.kind) {
    case "closure": { return runtimeCaptures(expression, scope); }
    case "tuple": case "variant": { return expression.fields.flatMap((field) => containsCell(field.slotType) ? visit(field.expression) : []); }
    case "block": { return expression.result === undefined ? [] : visit(expression.result); }
    case "match": { return expression.arms.flatMap((arm) => visit(arm.body)); }
    case "call": case "reference": case "integer": case "string": case "unit": case "assign": case "abort": { return []; }
    default: { return unreachable(expression); }
  }
};
// What the calls of an expression perform or require before any with meets it, outside the closures it makes.
export const calledEffects = (expression: Expression, effects: Requirements): readonly EffectReference[] => {
  if (expression.kind === "closure") { return []; }
  const own = expression.kind === "call" ? calleeEffects(expression, effects) : [];
  return [...own, ...children(expression).flatMap((child) => calledEffects(child, effects))];
};
// What the closures a value is made of call, before a with meets it: a closure in the scope of an impl that may abort, or
// One written in a with, holds that with's handler.
export const closureCalls = (expression: Expression, effects: Requirements): readonly EffectReference[] => {
  const visit = (node: Expression): readonly EffectReference[] => closureCalls(node, effects);
  switch (expression.kind) {
    case "closure": { return calledEffects(expression.body, effects); }
    case "tuple": case "variant": { return expression.fields.flatMap((field) => containsCell(field.slotType) ? visit(field.expression) : []); }
    case "block": { return expression.result === undefined ? [] : visit(expression.result); }
    case "match": { return expression.arms.flatMap((arm) => visit(arm.body)); }
    case "call": case "reference": case "integer": case "string": case "unit": case "assign": case "abort": { return []; }
    default: { return unreachable(expression); }
  }
};
// Each requirement a value holds, and whether a closure made in place holds it: such a closure names it as the function it
// Is made in does, while the rest are the handlers a call or a with builds in place, which do not outlive it.
export const heldRequirements = (expression: Expression, scope: RuntimeScope): readonly { readonly effect: EffectReference; readonly inClosure: boolean }[] => {
  const closures = new Set(closureCaptures(expression, scope).map((effect) => runtimeKey(effect)));
  return runtimeCaptures(expression, scope).map((effect) => ({ effect, inClosure: closures.has(runtimeKey(effect)) }));
};
export const heldOutsideClosures = (expression: Expression, scope: RuntimeScope): readonly EffectReference[] => heldRequirements(expression, scope).flatMap(({ effect, inClosure }) => inClosure ? [] : [effect]);

export const capturedRequirements = (expression: Expression, effects: Requirements): readonly EffectReference[] => {
  if (expression.kind === "closure") { return requiredEffects(expression.body, effects); }
  const boxed = boxedReferences(expression, effects);
  return [...boxed, ...children(expression).flatMap((child) => capturedRequirements(child, effects))];
};

export const functionRequirements = (source: Pick<ElaboratedFunction, "signature" | "body">, scope: RuntimeScope): { readonly required: readonly EffectReference[]; readonly captured: readonly EffectReference[] } => {
  const resultCaptures = containsCell(source.signature.result) ? runtimeCaptures(source.body, scope) : [];
  // A captured requirement is named, as an instance's variable cannot be written in a capture set; Alloc's variable is Alloc.
  const captured = [...capturedRequirements(source.body, scope.effects), ...resultCaptures].filter((effect) => effect.capability !== allocEffect(effect.loc).capability);
  return { required: effectSet([...requiredEffects(source.body, scope.effects), ...resultCaptures]), captured: effectSet(captured) };
};

// The names a callee declares its captured requirements by, `runtime_L4core10PartialOrdT`, by position among its requirements.
export const capturedNames = (fn: Pick<ElaboratedFunction, "binding" | "signature" | "body"> | undefined, scope: RuntimeScope): readonly (string | undefined)[] => {
  if (fn === undefined) { return []; }
  const named = new Set(functionRequirements(fn, scope).captured.map((effect) => runtimeKey(effect)));
  const reserved = scope.module.functions.map((candidate) => candidate.binding.name);
  return (scope.effects.get(fn.binding) ?? []).map((own) => named.has(runtimeKey(own)) ? runtimeName(own, reserved) : undefined);
};

// The effects each imported function's LTIR declaration requires, from the effects of every LTIR function by name.
export const importedEffects = (module: ElaboratedModule, declared: Readonly<ReadonlyMap<string, readonly EffectReference[]>> = new Map()): Requirements => new Map(module.imported.map((binding) => [binding, declared.get(binding.name) ?? fail(binding.loc, `internal error: no effects for imported function ${binding.name}`)] as const));

// An imported function declares its requirements in LTIR already, named ones with the name its callers pass them by.
export const importedCapabilities = (required: readonly EffectReference[], runtime: Readonly<ReadonlyMap<string, string>> | undefined, loc: Loc): readonly CapabilityArgument[] => required.flatMap((effect) => {
  const unnamed = describeCapability({ capability: effect.capability, args: effect.args, loc: effect.loc });
  const passed = runtime?.get(runtimeKey(effect));
  return effect.name !== undefined || passed !== unnamed ? [{ loc, name: effect.name ?? unnamed, capability: passed ?? unnamed }] : [];
});

// Imported functions start with their declared requirements, unnamed; the module's own functions grow to a fixpoint.
export const functionEffects = (module: ElaboratedModule, imported: Requirements = new Map()): Requirements => {
  const known = module.imported.map((binding): readonly [Binding, readonly EffectReference[]] => [binding, (imported.get(binding) ?? []).map((effect) => withoutName(effect))]);
  const effects = new Map<Binding, readonly EffectReference[]>([...known, ...module.functions.map((fn): readonly [Binding, readonly EffectReference[]] => [fn.binding, []])]);
  const update = (): boolean => {
    const changes = module.functions.map((fn) => {
      const { required } = functionRequirements(fn, { module, effects });
      const changed = required.length !== effects.get(fn.binding)?.length;
      effects.set(fn.binding, required);
      return changed;
    });
    return changes.some(Boolean);
  };
  while (update()) {
    // Requirements only grow, including across recursive call cycles.
  }
  return effects;
};

export { calleeEffects, instantiated };
