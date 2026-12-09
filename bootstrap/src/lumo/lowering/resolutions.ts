import type { Binding, Expression } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityArgument, Comput, EffectReference, Loc, Type as SyntaxType, WithEntry } from "#src/syntax.ts";
import type { CapabilityType, ImplDefinition, Resolution, Type } from "#src/lumo/typing/types.ts";
import { capabilityName, methodEffects, operationEffect, performedInstance } from "#src/lumo/lowering/capabilities.ts";
import { substitute, substituteEffects } from "#src/types/substitute.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { lowerType } from "#src/lumo/lowering/signatures.ts";
import { threaded } from "#src/lumo/lowering/threading.ts";
import { typeName } from "#src/lumo/typing/types.ts";

type Call = Extract<Expression, { readonly kind: "call" }>;
type Block = Extract<Expression, { readonly kind: "block" }>;
type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
type Runtime = Readonly<ReadonlyMap<string, string>> | undefined;
// `held` is what the result holds outside its closures, at the call's type arguments, which may not be a handler built in place.
interface SupplyContext { readonly effects: Requirements; readonly runtime: Runtime; readonly used: Readonly<Set<string>>; readonly held?: () => readonly EffectReference[] }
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

// A clause's requirements, each named as the with has it, and the arguments that pass them on to the method by its own names.
const clauseRequirements = (required: readonly (readonly [EffectReference, string])[], loc: Loc): { readonly effects: readonly EffectReference[]; readonly capabilityArguments: readonly CapabilityArgument[] } => ({
  effects: required.map(([effect, name]) => ({ kind: "capability", loc, capability: effect.capability, ...effect.args === undefined ? {} : { args: effect.args }, ...name === describeCapability(effect) ? {} : { name } })),
  capabilityArguments: required.flatMap(([effect, name]) => name === describeCapability(effect) ? [] : [{ loc, name: describeCapability(effect), capability: name }]),
});
interface Instantiation { readonly typeArguments: readonly SyntaxType[]; readonly substitutions: Readonly<ReadonlyMap<string, SyntaxType>>; readonly nested: Readonly<ReadonlyMap<string, string>> }

// A clause calls its method at the impl's type arguments.
// It requires what the method requires, under the names the with has them by, so the with hands them over as evidence and the clause captures nothing.
const inlineClause = (method: Readonly<ImplDefinition["methods"][number]>, instantiation: Instantiation, supply: Readonly<Supply>): Comput => {
  const { loc } = supply;
  const { typeArguments, substitutions, nested } = instantiation;
  if (method.binding.type.kind !== "function") { return fail(loc, "internal error: an impl method is not a function"); }
  const signature = threaded(method.binding.type);
  const { effects, capabilityArguments } = clauseRequirements(substituteEffects(methodEffects(supply.effects, method.binding), substitutions).map((effect) => [effect, passed(effect, nested, supply)] as const), loc);
  const parameters: readonly { readonly loc: Loc; readonly name: string; readonly type: SyntaxType }[] = signature.parameters.map((type, index) => ({ loc, name: `x${index}`, type: substitute(lowerType(type, loc), substitutions) }));
  const body: Comput = { kind: "call", loc, callee: { kind: "name", loc, name: method.binding.name }, typeArguments, capabilityArguments, arguments: parameters.map((parameter) => ({ kind: "name", loc, name: parameter.name })) };
  return { kind: "function", loc, aborts: false, typeParameters: [], effects, parameters, result: { kind: "return", loc, value: substitute(lowerType(signature.result, loc), substitutions) }, body };
};

// The variable the with that chose an impl bound its handler to, around the computation.
const chosenName = (resolution: Readonly<Resolution>, supply: Readonly<Supply>): string => {
  const effect = lowerCapability(resolution.instance, supply.loc);
  return supply.runtime?.get(key(effect)) ?? describeCapability(effect);
};

// Binds a fresh capability variable to a handler for the resolution's impl, after the impls it requires.
// The handler is written at the with rather than made by the impl's builder, so it captures nothing and the targets can keep it static.
const supplyResolution = (resolution: Readonly<Resolution>, supply: Readonly<Supply>): string => {
  const { impl } = resolution;
  const { loc } = supply;
  const typeArguments = resolution.typeArguments.map((type: Type) => lowerType(type, loc));
  const substitutions = new Map(impl.typeParameters.map((parameter, index) => [parameter.name, typeArguments[index]]));
  const nested = new Map(resolution.requirements.flatMap((requirement) => requirement === undefined ? [] : [[key(lowerCapability(requirement.instance, loc)), requirement.chosen === true ? chosenName(requirement, supply) : supplyResolution(requirement, supply)] as const]));
  const entries = impl.methods.map((method) => ({ loc, tag: method.operation, value: inlineClause(method, { typeArguments, substitutions, nested }, supply) }));
  const name = handlerName(supply.used);
  const { capability, args } = lowerCapability(resolution.instance, loc);
  supply.addEntry({ kind: "handlerEntry", loc, bindings: [{ loc, name, capability, ...args === undefined ? {} : { args } }], handler: { kind: "handler", loc, result: supply.result, capabilities: [{ loc, capability, ...args === undefined ? {} : { args }, entries }] } });
  return name;
};

// The handler a call or a with builds for an impl lives only through it, so what it returns may not hold the handler.
const requireUnheld = (built: Readonly<Call | Block>, held: SupplyContext["held"]): void => {
  const resolutions = built.kind === "call" ? built.instances.filter((resolution) => resolution.chosen !== true) : built.chosen ?? [];
  if (resolutions.length === 0 || held === undefined) { return; }
  const keys = new Set(held().map((effect) => key(effect)));
  const escaping = resolutions.find((resolution) => keys.has(key(lowerCapability(resolution.instance, built.loc))));
  const where = built.kind === "call" ? "an impl meets only for the call; meet it around the value with a with or a bound" : "the with meets only in its block";
  if (escaping !== undefined) { fail(built.loc, `the ${built.kind === "call" ? "call" : "with's block"} returns a value that holds {${typeName(escaping.instance)}}, which ${where}`); }
};
// A computation whose requirements impls meet runs inside a with that builds them; what it calls receives each by its variable.
const suppliedAt = (resolutions: readonly Resolution[], at: Readonly<Pick<Supply, "loc" | "result">>, context: Readonly<SupplyContext>): Supplied => {
  const entries: WithEntry[] = [];
  const enclosing: EffectReference[] = [];
  const supply: Supply = { ...context, loc: at.loc, result: at.result, addEntry: (entry) => { entries.push(entry); }, requireEnclosing: (effect) => { enclosing.push(effect); } };
  const names = resolutions.map((resolution) => [key(lowerCapability(resolution.instance, at.loc)), resolution.chosen === true ? chosenName(resolution, supply) : supplyResolution(resolution, supply)] as const);
  const runtime = names.length === 0 ? context.runtime : new Map([...context.runtime ?? [], ...names]);
  return { runtime, enclosing, wrap: (body) => entries.length === 0 ? body : { kind: "with", loc: at.loc, entries, body } };
};
const suppliedCall = (call: Readonly<Call>, context: Readonly<SupplyContext>): Supplied => { requireUnheld(call, context.held); return suppliedAt(call.instances, { loc: call.loc, result: lowerType(call.type, call.loc) }, context); };
// A with's block runs inside an LMIR with that builds the impls it chose, as a call's are built, and its calls pass them on.
// The with's result is the slot the block fills: a closure the block returns is a box there.
const suppliedBlock = (block: Readonly<Block>, context: Readonly<SupplyContext>, result: SyntaxType = lowerType(block.type, block.loc)): Supplied => { requireUnheld(block, context.held); return suppliedAt(block.chosen ?? [], { loc: block.loc, result }, context); };
// What a with's block requires of its enclosing function: what the impls it chose take.
const chosenEffects = (block: Readonly<Block>, effects: Requirements): readonly EffectReference[] => suppliedBlock(block, { effects, runtime: undefined, used: new Set() }).enclosing;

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

export { callerEffects, chosenEffects, performTarget, suppliedBlock, suppliedCall };
