import type { CapabilityDefinition, ImplDefinition, Type } from "#src/lumo/typing/types.ts";
import type { Comput, EffectReference, Loc, Program, Type as SyntaxType } from "#src/syntax.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { lowerType } from "#src/lumo/lowering/signatures.ts";

type Declaration = Program["declarations"][number];
type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;

// The caps an operation requires besides its own, which only an implicit cap's operations have.
const operationEffects = (definition: CapabilityDefinition, effects: readonly Type[], loc: Loc): readonly EffectReference[] => effects.flatMap((effect): readonly EffectReference[] => {
  if (effect.kind !== "capability") { return fail(loc, "internal error: an operation effect is not a cap"); }
  if (effect.definition === definition) { return []; }
  const args = effect.arguments.map((argument) => lowerType(argument, loc));
  return [{ kind: "capability", loc, capability: effect.definition.global ?? effect.definition.name, ...args.length === 0 ? {} : { args } }];
});

const nameType = (name: string, loc: Loc): SyntaxType => ({ kind: "name", loc, name, args: [] });

// A method of an imported impl is known by the binding its importer elaborated, so it is found by its LTIR name.
const methodEffects = (effects: Requirements, binding: Binding): readonly EffectReference[] => {
  const own = effects.get(binding);
  if (own !== undefined) { return own; }
  for (const [candidate, required] of effects) { if (candidate.name === binding.name) { return required; } }
  return [];
};

// What the impl's methods require together, each once, by the name the handler captures it under.
const capturedRequirements = (impl: ImplDefinition, effects: Requirements): readonly (readonly [string, EffectReference])[] => {
  const keyed = new Map<string, EffectReference>();
  for (const method of impl.methods) { for (const effect of methodEffects(effects, method.binding)) { keyed.set(describeCapability(effect), effect); } }
  return [...keyed.values()].map((effect, index) => [`e${index}`, effect]);
};

// A clause calls its method, passing each requirement the method has from what the handler captured.
const clause = (method: Readonly<ImplDefinition["methods"][number]>, context: { readonly impl: ImplDefinition; readonly effects: Requirements; readonly captured: readonly (readonly [string, EffectReference])[] }): Comput => {
  const { loc } = context.impl;
  const signature = method.binding.type;
  if (signature.kind !== "function") { return fail(loc, "internal error: an impl method is not a function"); }
  const parameters = signature.parameters.map((type, index) => ({ loc, name: `x${index}`, type: lowerType(type, loc) }));
  const required = new Set((context.effects.get(method.binding) ?? []).map((effect) => describeCapability(effect)));
  const capabilityArguments = context.captured.filter(([, effect]) => required.has(describeCapability(effect))).map(([name, effect]) => ({ loc, name: describeCapability(effect), capability: name }));
  const call: Comput = { kind: "call", loc, callee: { kind: "name", loc, name: method.binding.name }, typeArguments: context.impl.typeParameters.map((parameter) => nameType(parameter.name, loc)), capabilityArguments, arguments: signature.parameters.map((_type, index) => ({ kind: "name", loc, name: `x${index}` })) };
  return { kind: "function", loc, aborts: false, typeParameters: [], effects: [], parameters, result: { kind: "return", loc, value: lowerType(signature.result, loc) }, body: call };
};

// A cap's LTIR name, which the code that implements it outside the program also uses.
export const capabilityName = (definition: CapabilityDefinition): string => definition.global ?? definition.name;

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

// Operations cannot abort: no Lumo handler can catch an abort from code outside the program. A trap operation returns !.
export const capabilityDeclaration = (definition: CapabilityDefinition): Declaration => ({
  kind: "capabilityDeclaration", loc: definition.loc, name: capabilityName(definition), parameters: definition.typeParameters.map((parameter) => ({ loc: parameter.loc, name: parameter.name })),
  entries: definition.operations.map((operation) => ({
    loc: operation.loc, tag: operation.name,
    type: { kind: "function", loc: operation.loc, aborts: false, effects: operationEffects(definition, operation.signature.effects, operation.loc), parameters: operation.signature.parameters.map((type) => lowerType(type, operation.loc)), result: { kind: "return", loc: operation.loc, value: operation.trap ? { kind: "name", loc: operation.loc, name: "!", args: [] } : lowerType(operation.signature.result, operation.loc) } },
  })),
});

// `impl[T: PartialEq] Option[T]: PartialEq` lowers to a function that builds a handler for any result type R:
// `fn _I0 [T, R] {e0: PartialEq[T]} (): handler[R] for PartialEq[Option[T]] at {e0}`, whose clauses call the methods.
export const implDeclaration = (impl: ImplDefinition, effects: Requirements): Declaration => {
  const { loc } = impl;
  const taken = new Set(impl.typeParameters.map((parameter) => parameter.name));
  const fresh = (name: string): string => taken.has(name) ? fresh(`${name}$`) : name;
  const result = fresh("R");
  const captured = capturedRequirements(impl, effects);
  const instance = { loc, capability: capabilityName(impl.instance.definition), args: impl.instance.arguments.map((argument) => lowerType(argument, loc)) };
  const entries = impl.methods.map((method) => ({ loc, tag: method.operation, value: clause(method, { impl, effects, captured }) }));
  const handler: Comput = { kind: "handler", loc, result: nameType(result, loc), capabilities: [{ ...instance, entries }] };
  const type: SyntaxType = { kind: "handler", loc, result: nameType(result, loc), effects: [], capabilities: [instance], captures: captured.map(([name]) => name) };
  return { kind: "functionDeclaration", loc, aborts: false, name: impl.global, typeParameters: [...impl.typeParameters.map((parameter) => ({ loc, name: parameter.name })), { loc, name: result }], effects: captured.map(([name, effect]) => ({ kind: effect.kind, loc: effect.loc, capability: effect.capability, args: effect.args, name })), parameters: [], result: type, body: handler };
};

export { capturedRequirements, methodEffects, operationEffects };
