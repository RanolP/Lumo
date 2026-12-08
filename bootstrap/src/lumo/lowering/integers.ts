import type { Argument, Binding, ElaboratedFunction, ElaboratedModule, Expression } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityArgument, EffectReference, Loc, Program, Type } from "#src/syntax.ts";
import { fail, unreachable } from "#src/diagnostic.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { containsBox } from "#src/lumo/lowering/captures.ts";
import { describeCapability } from "#src/types/describe.ts";
import { operationEffect } from "#src/lumo/lowering/capabilities.ts";
import { runtimeEffects } from "#src/lumo/lowering/signatures.ts";

type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
// A requirement as its callers' callers see it: the name it is passed by belongs to the declaring function.
const withoutName = (effect: EffectReference): EffectReference => ({ kind: "capability", loc: effect.loc, capability: effect.capability, ...effect.args === undefined ? {} : { args: effect.args } });
interface RuntimeScope {
  readonly module: ElaboratedModule;
  readonly effects: Requirements;
}

const runtimeType = (type: Type): boolean => {
  switch (type.kind) {
    case "tag": case "name": { return type.kind === "name" && type.args.some(runtimeType); }
    case "mu": case "forall": { return runtimeType(type.body); }
    case "tuple": case "union": { return type.items.some(runtimeType); }
    case "return": { return runtimeType(type.value); }
    case "thunk": { return type.effects.length > 0 || runtimeType(type.computation); }
    case "function": { return type.effects.length > 0 || type.parameters.some(runtimeType) || runtimeType(type.result); }
    case "bundle": { return type.entries.some((entry) => runtimeType(entry.type)); }
    case "handler": { return type.effects.length > 0 || runtimeType(type.result); }
    default: { return unreachable(type); }
  }
};

const children = (expression: Expression): readonly Expression[] => {
  switch (expression.kind) {
    case "closure": { return [expression.body]; }
    case "add": { return [expression.left, expression.right]; }
    case "call": { return [expression.callee, ...expression.arguments.map((argument) => argument.expression)]; }
    case "tuple": case "variant": { return expression.fields.map((field) => field.expression); }
    case "block": { return [...expression.statements.map((statement) => statement.kind === "let" ? statement.value : statement.expression), ...(expression.result === undefined ? [] : [expression.result])]; }
    case "match": { return [expression.subject, ...expression.arms.map((arm) => arm.body)]; }
    case "integer": case "unit": case "reference": { return []; }
    default: { return unreachable(expression); }
  }
};

const calleeEffects = (callee: Expression, effects: Requirements): readonly EffectReference[] => {
  if (callee.kind === "reference" && callee.binding.kind === "function") { return effects.get(callee.binding) ?? []; }
  if (callee.kind === "reference" && callee.binding.kind === "operation") { return [operationEffect(callee.binding, callee.loc)]; }
  if (callee.kind === "closure") { return []; }
  return callee.type.kind === "box" ? [] : runtimeEffects(callee.loc);
};

const boxedSlots = (expression: Expression): readonly Argument[] => {
  if (expression.kind === "variant" || expression.kind === "tuple") { return expression.fields; }
  if (expression.kind === "call") { return expression.arguments; }
  return expression.kind === "block" ? expression.statements.flatMap((statement) => statement.kind === "let" ? [{ slotType: statement.binding.type, slotMode: statement.slotMode, expression: statement.value }] : []) : [];
};
const boxedReferences = (expression: Expression, effects: Requirements): readonly EffectReference[] => boxedSlots(expression).flatMap((slot) => slot.slotType.kind === "box" && slot.expression.kind === "reference" ? effects.get(slot.expression.binding) ?? [] : []);

const ownEffects = (expression: Expression, effects: Requirements): readonly EffectReference[] => {
  if (expression.kind === "call") { return [...calleeEffects(expression.callee, effects), ...boxedReferences(expression, effects)]; }
  if (expression.kind !== "add" || expression.type.kind !== "integer") { return boxedReferences(expression, effects); }
  const { name } = expression.type;
  return runtimeEffects(expression.loc).filter((effect) => effect.capability === "Trap" || effect.args?.every((type) => type.kind === "name" && type.name === name) === true);
};

const callCaptures = (expression: Extract<Expression, { readonly kind: "call" }>, scope: RuntimeScope, recursion: { readonly active: Readonly<ReadonlySet<Binding>>; readonly visit: (body: Expression, active: Readonly<ReadonlySet<Binding>>) => readonly EffectReference[] }): readonly EffectReference[] => {
  const { callee } = expression;
  const fn = callee.kind === "reference" ? scope.module.functions.find((candidate) => candidate.binding === callee.binding) : undefined;
  if (callee.kind === "reference" && containsBox(expression.type) && scope.module.imported.includes(callee.binding)) { return fail(expression.loc, "calling an imported function that returns box is not yet supported"); }
  return containsBox(expression.type) && fn !== undefined && !recursion.active.has(fn.binding) ? recursion.visit(fn.body, new Set([...recursion.active, fn.binding])) : [];
};

export const runtimeKey = (effect: EffectReference): string => capabilityKey(new Map(), effect);
export const runtimeName = (effect: EffectReference, reserved: readonly string[]): string => {
  const fresh = (name: string): string => reserved.includes(name) ? fresh(`${name}$`) : name;
  return fresh(effect.capability === "Trap" ? "runtimeTrap" : `runtimeAdd${effect.args?.map((type) => type.kind === "name" ? type.name : "").join("")}`);
};
export const effectSet = (effects: readonly EffectReference[]): readonly EffectReference[] => [...new Map(effects.map((effect) => [runtimeKey(effect), effect])).values()];

export const requiredEffects = (expression: Expression, effects: Requirements): readonly EffectReference[] => [
  ...ownEffects(expression, effects), ...children(expression).flatMap((child) => requiredEffects(child, effects)),
];

// Only returned closures carry runtime locality; evaluating an integer computation does not.
export const runtimeCaptures = (expression: Expression, scope: RuntimeScope, active: Readonly<ReadonlySet<Binding>> = new Set()): readonly EffectReference[] => {
  const visit = (node: Expression): readonly EffectReference[] => runtimeCaptures(node, scope, active);
  switch (expression.kind) {
    case "closure": { return requiredEffects(expression.body, scope.effects); }
    case "reference": { return expression.binding.kind === "function" ? scope.effects.get(expression.binding) ?? [] : []; }
    case "tuple": case "variant": { return expression.fields.flatMap((field) => containsBox(field.slotType) ? visit(field.expression) : []); }
    case "block": { return expression.result === undefined ? [] : visit(expression.result); }
    case "match": { return expression.arms.flatMap((arm) => visit(arm.body)); }
    case "call": { return callCaptures(expression, scope, { active, visit: (body, next) => runtimeCaptures(body, scope, next) }); }
    case "integer": case "unit": case "add": { return []; }
    default: { return unreachable(expression); }
  }
};

export const capturedRequirements = (expression: Expression, effects: Requirements): readonly EffectReference[] => {
  if (expression.kind === "closure") { return requiredEffects(expression.body, effects); }
  const boxed = boxedReferences(expression, effects);
  return [...boxed, ...children(expression).flatMap((child) => capturedRequirements(child, effects))];
};

export const functionRequirements = (source: Pick<ElaboratedFunction, "signature" | "body">, scope: RuntimeScope): { readonly required: readonly EffectReference[]; readonly captured: readonly EffectReference[] } => {
  const resultCaptures = containsBox(source.signature.result) ? runtimeCaptures(source.body, scope) : [];
  return { required: effectSet([...requiredEffects(source.body, scope.effects), ...resultCaptures]), captured: effectSet([...capturedRequirements(source.body, scope.effects), ...resultCaptures]) };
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

export const requiresRuntimeDeclarations = (declarations: Program["declarations"]): boolean => declarations.some((declaration) => declaration.kind === "typeDeclaration" ? runtimeType(declaration.body) : declaration.kind === "functionDeclaration" && (declaration.effects.length > 0 || declaration.parameters.some((parameter) => runtimeType(parameter.type)) || runtimeType(declaration.result)));

export const runtimeDeclarations = (loc: Loc): Program["declarations"] => {
  const name = (value: string): Type => ({ kind: "name", loc, name: value, args: [] });
  return [
    { kind: "capabilityDeclaration", loc, name: "Trap", parameters: [], entries: [{ loc, tag: "trap", type: { kind: "function", loc, aborts: false, effects: [], parameters: [], result: { kind: "return", loc, value: name("!") } } }] },
    { kind: "capabilityDeclaration", loc, name: "Add", parameters: ["L", "R", "O"].map((parameter) => ({ loc, name: parameter })), entries: [{ loc, tag: "trapping_add", type: { kind: "function", loc, aborts: false, effects: [{ kind: "capability", loc, capability: "Trap" }], parameters: [name("L"), name("R")], result: { kind: "return", loc, value: name("O") } } }] },
  ];
};
