import type { Argument, Binding, Expression } from "#src/lumo/typing/elaborated.ts";
import { CaptureAnalysis, wraps } from "#src/lumo/lowering/captures.ts";
import type { EffectReference, Loc } from "#src/syntax.ts";
import { abortEffect, operationEffect, operationEffects } from "#src/lumo/lowering/capabilities.ts";
import { allocEffect, lowerType, runtimeEffects } from "#src/lumo/lowering/signatures.ts";
import { capabilityId, noAliases } from "#src/types/normalize.ts";
import type { CellFacts } from "#src/lumo/lowering/cells.ts";
import { substituteEffects } from "#src/types/substitute.ts";
import { unreachable } from "#src/diagnostic.ts";

type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
type Call = Extract<Expression, { readonly kind: "call" }>;
type Block = Extract<Expression, { readonly kind: "block" }>;
// What the effect rules read: each function's requirements, and which types hold a cell.
interface EffectFacts { readonly effects: Requirements; readonly cells: CellFacts }
// What the impls a call or a with builds take from the enclosing function, and which of a requirement they leave unmet.
interface SupplyFacts {
  readonly taken: (built: Readonly<Call | Block>, effects: Requirements) => readonly EffectReference[];
  readonly unmet: (built: Readonly<Call | Block>, required: readonly EffectReference[]) => readonly EffectReference[];
}
interface SuppliedFacts extends EffectFacts { readonly supplies: SupplyFacts }
// A requirement as its callers' callers see it: the name it is passed by belongs to the declaring function.
const withoutName = (effect: EffectReference): EffectReference => ({ kind: "capability", loc: effect.loc, capability: effect.capability, ...effect.args === undefined ? {} : { args: effect.args } });

const children = (expression: Expression): readonly Expression[] => {
  switch (expression.kind) {
    case "closure": { return [expression.body]; }
    case "assign": case "abort": { return [expression.value]; }
    case "call": { return [expression.callee, ...expression.arguments.map((argument) => argument.expression)]; }
    case "tuple": case "variant": { return expression.fields.map((field) => field.expression); }
    case "block": { return [...expression.statements.map((statement) => statement.kind === "let" ? statement.value : statement.expression), ...(expression.result === undefined ? [] : [expression.result])]; }
    case "match": { return [expression.subject, ...expression.arms.flatMap((arm) => arm.guard === undefined ? [arm.body] : [arm.guard, arm.body])]; }
    case "integer": case "string": case "unit": case "reference": { return []; }
    default: { return unreachable(expression); }
  }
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
const boxedReferences = (expression: Expression, facts: EffectFacts): readonly EffectReference[] => boxedSlots(expression).flatMap((slot) => (slot.slotType.kind === "box" || wraps(slot, facts.cells)) && slot.expression.kind === "reference" ? heldByThunk(slot.expression, facts.effects) : []);
// A variant of a recursive enum with fields, and a closure that holds a value or performs a cap, build a heap cell from
// Alloc; `nested` is what the closure's body requires.
const builtCells = (expression: Expression, nested: readonly EffectReference[], cells: CellFacts): readonly EffectReference[] => {
  const rolled = expression.kind === "variant" && expression.fields.length > 0 && expression.type.kind === "enum" && cells.isRecursive(expression.type.definition);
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
// What an expression requires itself, apart from its children; `required` is what the body of an impl written in a with requires.
const ownEffects = (expression: Expression, facts: SuppliedFacts, required: Required): readonly EffectReference[] => {
  const { effects, supplies } = facts;
  if (expression.kind === "abort") { return expression.direct ? [] : [abortEffect(expression)]; }
  if (expression.kind === "call") { return [...supplies.unmet(expression, calleeEffects(expression, effects)), ...supplies.taken(expression, effects), ...boxedReferences(expression, facts)]; }
  if (expression.kind === "block") { return [...supplies.taken(expression, effects), ...inlineEffects(expression, required), ...carriedCells(expression), ...boxedReferences(expression, facts)]; }
  return boxedReferences(expression, facts);
};

// The identity of a runtime effect the lowering passes or holds (capabilityId).
const runtimeId = (effect: EffectReference): number => capabilityId(noAliases, effect);
const runtimeName = (effect: EffectReference, reserved: readonly string[]): string => {
  const fresh = (name: string): string => reserved.includes(name) ? fresh(`${name}$`) : name;
  return fresh(`runtime${effect.capability}${effect.args?.map((type) => type.kind === "name" ? type.name : "").join("") ?? ""}`);
};
const effectSet = (effects: readonly EffectReference[]): readonly EffectReference[] => [...new Map(effects.map((effect) => [runtimeId(effect), effect])).values()];

// What the calls of an expression perform or require before any with meets it, outside the closures it makes.
const calledEffects = (expression: Expression, effects: Requirements): readonly EffectReference[] => {
  if (expression.kind === "closure") { return []; }
  const own = expression.kind === "call" ? calleeEffects(expression, effects) : [];
  return [...own, ...children(expression).flatMap((child) => calledEffects(child, effects))];
};
// What the closures a value is made of call, before a with meets it: a closure in the scope of an impl that may abort, or
// One written in a with, holds that with's handler.
const closureCalls = (expression: Expression, facts: EffectFacts): readonly EffectReference[] => {
  const visit = (node: Expression): readonly EffectReference[] => closureCalls(node, facts);
  switch (expression.kind) {
    case "closure": { return calledEffects(expression.body, facts.effects); }
    case "tuple": case "variant": { return expression.fields.flatMap((field) => facts.cells.containsCell(field.slotType) ? visit(field.expression) : []); }
    case "block": { return expression.result === undefined ? [] : visit(expression.result); }
    case "match": { return expression.arms.flatMap((arm) => visit(arm.body)); }
    case "call": case "reference": case "integer": case "string": case "unit": case "assign": case "abort": { return []; }
    default: { return unreachable(expression); }
  }
};

export { boxedReferences, builtCells, calledEffects, calleeEffects, children, closureCalls, effectSet, heldByThunk, instantiated, isAlloc, ownEffects, runtimeId, runtimeName, withoutName };
export type { EffectFacts, SuppliedFacts, SupplyFacts };
