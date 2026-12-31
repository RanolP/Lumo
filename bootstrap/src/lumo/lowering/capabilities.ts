import type { Binding, ElaboratedModule, Expression } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityArgument, CapabilityInstance, EffectReference, Loc, Program, Type as SyntaxType } from "#src/syntax.ts";
import type { CapabilityDefinition, CapabilityType, Type } from "#src/lumo/typing/types.ts";
import { writtenInstance, writtenType } from "#src/lumo/written-name.ts";
import { argumentFor } from "#src/effects/arguments.ts";
import { fail } from "#src/diagnostic.ts";
import { lowerType } from "#src/lumo/lowering/signatures.ts";
import { substituteEffects } from "#src/types/substitute.ts";
import { threaded } from "#src/lumo/lowering/threaded-types.ts";
import { writtenId } from "#src/effects/variables.ts";

type Declaration = Program["declarations"][number];
type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;

// An operation's type keeps its parameters' names, which the host that implements it reads.
const parameterOf = (name: string | undefined, type: SyntaxType): { readonly source?: string; readonly type: SyntaxType } => name === undefined || name === "_" ? { type } : { source: name, type };

// The caps an operation requires besides its own, which only an implicit cap's operations have.
const operationEffects = (definition: CapabilityDefinition, effects: readonly Type[], loc: Loc): readonly EffectReference[] => effects.flatMap((effect): readonly EffectReference[] => {
  if (effect.kind !== "capability") { return fail(loc, "internal error: an operation effect is not a cap"); }
  if (effect.definition === definition) { return []; }
  const args = effect.arguments.map((argument) => lowerType(argument, loc));
  return [{ kind: "capability", loc, capability: effect.definition.global ?? effect.definition.name, ...args.length === 0 ? {} : { args } }];
});

// A method of an imported impl is known by the binding its importer elaborated, so it is found by its LTIR name.
const methodEffects = (effects: Requirements, binding: Binding): readonly EffectReference[] => {
  const own = effects.get(binding);
  if (own !== undefined) { return own; }
  for (const [candidate, required] of effects) { if (candidate.name === binding.name) { return required; } }
  return [];
};

// What a cap with an fn! operation stops a fn by, and what meets it inside the fn.
const isOutOfMemory = ({ capability }: EffectReference): boolean => capability === "AllocError";
const failure = (effect: EffectReference): string => {
  if (isOutOfMemory(effect)) { return "run out of memory"; }
  const raised = effect.capability === "_L4core5Raise" ? effect.args?.at(0) : undefined;
  return raised === undefined ? `abort through ${writtenInstance(effect)}` : `raise ${writtenType(raised)}`;
};
const remedy = (effect: EffectReference): string => isOutOfMemory(effect) ? "with AllocError = core.trap_on_oom();" : `with ${writtenInstance(effect)} { … };`;

// A cap's LTIR name, which the code that implements it outside the program also uses.
export const capabilityName = (definition: CapabilityDefinition): string => definition.global ?? definition.name;

// A cap instance as the effect that requires it.
export const lowerCapability = (type: CapabilityType, loc: Loc): EffectReference => {
  const args = type.arguments.map((argument) => lowerType(argument, loc));
  return { kind: "capability", loc, capability: capabilityName(type.definition), ...args.length === 0 ? {} : { args } };
};

// The caps the operation of a clause declares, by number: the performer passes them, so the clause requires them itself.
export type Declared = Readonly<ReadonlySet<number>>;

// The caps an operation of the instance declares, at the instance's arguments, by number.
export const declaredEffects = (instance: CapabilityType, operation: string, loc: Loc): Declared => {
  const lowered = lowerCapability(instance, loc);
  const substitutions = new Map(instance.definition.typeParameters.map((parameter, index): readonly [string, SyntaxType] => [parameter.name, lowered.args?.[index] ?? { kind: "name", loc, name: parameter.name, args: [] }]));
  const found = instance.definition.operations.find((candidate) => candidate.name === operation);
  return new Set(found === undefined ? [] : substituteEffects(operationEffects(instance.definition, found.signature.effects, loc), substitutions).map((effect) => writtenId(effect)));
};

// The cap instance an operation call performs, as the effect its callers require; its type arguments are the call's.
export const operationEffect = (binding: Binding, typeArguments: readonly Type[], loc: Loc): EffectReference => {
  if (binding.capability === undefined) { return fail(loc, "internal error: operation without a cap"); }
  const args = typeArguments.map((argument) => lowerType(argument, loc));
  return { kind: "capability", loc, capability: capabilityName(binding.capability), ...args.length === 0 ? {} : { args } };
};

// The cap instance a perform names: its cap and, when it has any, its type arguments.
export const performedInstance = (binding: Binding, typeArguments: readonly Type[], loc: Loc): { readonly capability: string; readonly args?: readonly SyntaxType[] } => {
  const { capability, args } = operationEffect(binding, typeArguments, loc);
  return args === undefined ? { capability } : { capability, args };
};

// The raise of core's Abort at the type an abort's value has, which the with that chose the impl handles.
export const abortEffect = (expression: Extract<Expression, { readonly kind: "abort" }>): EffectReference => ({ kind: "capability", loc: expression.loc, capability: capabilityName(expression.capability), args: [lowerType(expression.value.type, expression.loc)] });

// The LTIR names of the caps a module sees that have an fn! operation: a function that requires one may not return.
export const abortingCapabilities = (module: Pick<ElaboratedModule, "scope">): ReadonlySet<string> => {
  const { scope } = module;
  const modules = [scope, ...scope.imports.values(), ...scope.options.prelude === undefined ? [] : [scope.options.prelude]];
  const aborting = modules.flatMap((each) => [...each.capabilities.values()].filter((definition) => definition.operations.some((operation) => operation.aborts)));
  return new Set(aborting.map((definition) => capabilityName(definition)));
};

// An fn! operation may abort to the with that chose its impl; code outside the program implements only the others.
export const capabilityDeclaration = (definition: CapabilityDefinition): Declaration => ({
  kind: "capabilityDeclaration", loc: definition.loc, name: capabilityName(definition), parameters: definition.typeParameters.map((parameter) => ({ loc: parameter.loc, name: parameter.name })),
  entries: definition.operations.map((operation) => ({
    loc: operation.loc, tag: operation.name,
    type: { kind: "function", loc: operation.loc, aborts: operation.aborts, effects: operationEffects(definition, operation.signature.effects, operation.loc), parameters: threaded(operation.signature).parameters.map((type, index) => parameterOf(operation.parameterNames[index], lowerType(type, operation.loc))), result: { kind: "return", loc: operation.loc, value: lowerType(threaded(operation.signature).result, operation.loc) } },
  })),
});

// Whether the variable is the one the effect's unnamed requirement binds, its instance (ltir.typ: `{Log}` is `{Log: Log}`).
export const isOwnVariable = (variable: CapabilityInstance, effect: Readonly<EffectReference>): boolean => writtenId(variable) === writtenId(effect);


// A requirement's name is an identifier.
export const requirementName = (variable: CapabilityInstance): string => variable.args === undefined ? variable.capability : fail(variable.loc, "internal error: a capability variable with type arguments cannot name a requirement");

// The argument handing the variable to the effect: none when it is an unnamed effect's own, which a left-out slot takes.
export const handing = (effect: Readonly<EffectReference>, variable: CapabilityInstance, loc: Loc): readonly CapabilityArgument[] => effect.name === undefined && isOwnVariable(variable, effect) ? [] : [argumentFor(effect, variable, loc)];

// The arguments, one for each target. Type arguments can make two unnamed requirements one instance, as Enc[A] and Enc[B]
// At (i32, i32) or Layout[T] and Layout[u8] at u8: one impl meets an instance wherever a function names it, so one argument
// Hands both (ltir.typ: 요구의 단위는 cap 이름과 타입 인자의 조합이다).
export const handedOnce = (written: readonly CapabilityArgument[]): readonly CapabilityArgument[] => [...new Map(written.map((argument) => [writtenId(argument.target), argument])).values()];

/**
 * Reports a fn used as a value that may not return. A fn type takes only a fn that returns: it has no fn! form yet, so what
 * a fn value aborts through has to be met inside it.
 * @param {Loc} loc The fn, a closure or a named one where a fn value is expected.
 * @param {readonly EffectReference[]} aborting The caps with an fn! operation it requires.
 * @returns {never} Nothing: it fails.
 */
export const refuseAborting = (loc: Loc, aborting: readonly EffectReference[]): never => {
  const failures = [...new Set(aborting.map((effect) => failure(effect)))];
  const remedies = [...new Set(aborting.map((effect) => remedy(effect)))];
  return fail(loc, `this fn may ${failures.join(" or ")}, but a fn value has to return; handle it inside the fn: ${remedies.join(" ")}`);
};

export { methodEffects, operationEffects };
