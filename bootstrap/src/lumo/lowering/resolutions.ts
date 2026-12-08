import type { Binding, Expression } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityType, Resolution, Type } from "#src/lumo/typing/types.ts";
import type { Comput, EffectReference, Loc, Type as SyntaxType, WithEntry } from "#src/syntax.ts";
import { capabilityName, capturedRequirements, operationEffect, performedInstance } from "#src/lumo/lowering/capabilities.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";
import { lowerType } from "#src/lumo/lowering/signatures.ts";
import { substituteEffects } from "#src/types/substitute.ts";

type Call = Extract<Expression, { readonly kind: "call" }>;
type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
type Runtime = Readonly<ReadonlyMap<string, string>> | undefined;
interface SupplyContext { readonly effects: Requirements; readonly runtime: Runtime; readonly used: Readonly<Set<string>> }
// The with entries that build a call's impls, and the requirements those impls take from the enclosing function.
interface Supply extends SupplyContext {
  readonly loc: Loc;
  readonly result: SyntaxType;
  readonly addEntry: (entry: WithEntry) => void;
  readonly requireEnclosing: (effect: EffectReference) => void;
}
interface Supplied {
  readonly runtime: Runtime;
  readonly enclosing: readonly EffectReference[];
  readonly wrap: (body: Comput) => Comput;
}

// Printed LTIR identifiers take letters, digits and `_`, so handler variables are numbered rather than primed.
const handlerName = (used: Readonly<Set<string>>, index = 0): string => {
  if (used.has(`impl${index}`)) { return handlerName(used, index + 1); }
  used.add(`impl${index}`);
  return `impl${index}`;
};
const key = (effect: EffectReference): string => capabilityKey(new Map(), effect);
const lowerCapability = (type: CapabilityType, loc: Loc): EffectReference => {
  const args = type.arguments.map((argument) => lowerType(argument, loc));
  return { kind: "capability", loc, capability: capabilityName(type.definition), ...args.length === 0 ? {} : { args } };
};

// A builder requirement comes from an impl built earlier in the same with, or else from the enclosing function.
const passed = (effect: EffectReference, nested: Readonly<ReadonlyMap<string, string>>, supply: Readonly<Supply>): string => {
  const built = nested.get(key(effect));
  if (built !== undefined) { return built; }
  supply.requireEnclosing(effect);
  return supply.runtime?.get(key(effect)) ?? describeCapability(effect);
};

// Binds a fresh capability variable to the handler the impl's builder makes, after the impls it requires.
const supplyResolution = (resolution: Readonly<Resolution>, supply: Readonly<Supply>): string => {
  const { impl } = resolution;
  const { loc } = supply;
  const typeArguments = resolution.typeArguments.map((type: Type) => lowerType(type, loc));
  const substitutions = new Map(impl.typeParameters.map((parameter, index) => [parameter.name, typeArguments[index]]));
  const nested = new Map(resolution.requirements.flatMap((requirement) => requirement === undefined ? [] : [[key(lowerCapability(requirement.instance, loc)), supplyResolution(requirement, supply)] as const]));
  const capabilityArguments = capturedRequirements(impl, supply.effects).map(([parameter, effect]) => ({ loc, name: parameter, capability: passed(substituteEffects([effect], substitutions)[0], nested, supply) }));
  const name = handlerName(supply.used);
  const { capability, args } = lowerCapability(resolution.instance, loc);
  supply.addEntry({ kind: "handlerEntry", loc, bindings: [{ loc, name, capability, ...args === undefined ? {} : { args } }], handler: { kind: "call", loc, callee: { kind: "name", loc, name: impl.global }, typeArguments: [...typeArguments, supply.result], capabilityArguments, arguments: [] } });
  return name;
};

// A call whose requirements impls meet runs inside a with that builds them; its callee receives each by its variable.
const suppliedCall = (call: Readonly<Call>, context: Readonly<SupplyContext>): Supplied => {
  const entries: WithEntry[] = [];
  const enclosing: EffectReference[] = [];
  const supply: Supply = { ...context, loc: call.loc, result: lowerType(call.type, call.loc), addEntry: (entry) => { entries.push(entry); }, requireEnclosing: (effect) => { enclosing.push(effect); } };
  const names = call.instances.map((resolution) => [key(lowerCapability(resolution.instance, call.loc)), supplyResolution(resolution, supply)] as const);
  const runtime = names.length === 0 ? context.runtime : new Map([...context.runtime ?? [], ...names]);
  return { runtime, enclosing, wrap: (body) => entries.length === 0 ? body : { kind: "with", loc: call.loc, entries, body } };
};

// What a call requires of its enclosing function: the callee's requirements less those impls meet, and what the impls take.
const callerEffects = (call: Call, required: readonly EffectReference[], effects: Requirements): readonly EffectReference[] => {
  if (call.instances.length === 0) { return required; }
  const met = new Set(call.instances.map((resolution) => key(lowerCapability(resolution.instance, call.loc))));
  return [...required.filter((effect) => !met.has(key(effect))), ...suppliedCall(call, { effects, runtime: undefined, used: new Set() }).enclosing];
};

// A perform names its cap instance, or the variable a with bound the instance's impl to.
const performTarget = (binding: Binding, typeArguments: readonly Type[], { loc, runtime }: { readonly loc: Loc; readonly runtime: Runtime }): { readonly capability: string; readonly args?: readonly SyntaxType[] } => {
  const effect = operationEffect(binding, typeArguments, loc);
  const name = runtime?.get(key(effect));
  return name === undefined || name === describeCapability(effect) ? performedInstance(binding, typeArguments, loc) : { capability: name };
};

export { callerEffects, performTarget, suppliedCall };
