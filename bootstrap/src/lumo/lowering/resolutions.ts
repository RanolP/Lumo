import type { Binding, Expression } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityArgument, CapabilityInstance, Comput, EffectReference, Loc, Type as SyntaxType, Value, WithEntry } from "#src/syntax.ts";
import type { ImplDefinition, InlineMethod, Resolution, Type } from "#src/lumo/typing/types.ts";
import { abortEffect, capabilityName, declaredEffects, handedOnce, handing, isOwnVariable, lowerCapability, methodEffects, operationEffect, operationEffects, performedInstance, requirementName } from "#src/lumo/lowering/capabilities.ts";
import { argumentFor, effectInstance } from "#src/effects/arguments.ts";
import { namedInstance, writtenId } from "#src/effects/variables.ts";
import { substitute, substituteEffects } from "#src/types/substitute.ts";
import { threaded, writes } from "#src/lumo/lowering/threading.ts";
import type { Declared } from "#src/lumo/lowering/capabilities.ts";
import { fail } from "#src/diagnostic.ts";
import { lowerType } from "#src/lumo/lowering/signatures.ts";
import { typeName } from "#src/lumo/typing/types.ts";

type Call = Extract<Expression, { readonly kind: "call" }>;
type Block = Extract<Expression, { readonly kind: "block" }>;
type Abort = Extract<Expression, { readonly kind: "abort" }>;
type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
// The capability variable each requirement in scope is passed by, by its number (writtenId).
type Runtime = Readonly<ReadonlyMap<number, CapabilityInstance>> | undefined;
// The operation a clause is for: whether it may abort, and the caps it declares.
interface ClauseOperation { readonly aborts: boolean; readonly declared: Declared }
// `held` is what the result holds outside its closures, at the call's type arguments, which may not be a handler built in place.
// `inline` lowers a fn of an impl written in a with as its clause, where the with is; without it only effects are wanted.
// `heldInClosures` is what the closures it returns hold, which may be the handler of an impl that may abort or one written
// In the with: closures take those from the with rather than rebuild them.
// `carried` is what a with's block that changes places gives them when it is aborted: their values from before it.
// `aborting` names the caps that have an fn! operation: a clause that requires none of them does not abort.
interface SupplyContext { readonly carried?: readonly Value[]; readonly effects: Requirements; readonly aborting: Readonly<ReadonlySet<string>>; readonly runtime: Runtime; readonly used: Readonly<Set<string>>; readonly held?: () => readonly EffectReference[]; readonly heldInClosures?: () => readonly EffectReference[]; readonly inline?: (method: InlineMethod, operation: ClauseOperation) => Comput }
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
// The variable the effect is passed by in scope: the one a with bound or a requirement named, else its own.
const variableIn = (runtime: Runtime, effect: EffectReference): CapabilityInstance => runtime?.get(writtenId(effect)) ?? effectInstance(effect, effect.loc);

// A builder requirement comes from an impl built earlier in the same with, or else from the enclosing function.
const passed = (effect: EffectReference, nested: Readonly<ReadonlyMap<number, CapabilityInstance>>, supply: Readonly<Supply>): CapabilityInstance => {
  const built = nested.get(writtenId(effect));
  if (built !== undefined) { return built; }
  supply.requireEnclosing(effect);
  return variableIn(supply.runtime, effect);
};

// A clause's requirements, each named as the with has it, and the arguments that pass them on to the method by its own names.
// Requirements the impl's type arguments made one, as Layout[T]'s and Layout[u8]'s at u8, are the clause's one.
const clauseRequirements = (required: readonly (readonly [EffectReference, CapabilityInstance])[], loc: Loc): { readonly effects: readonly EffectReference[]; readonly capabilityArguments: readonly CapabilityArgument[] } => {
  const named = ([effect, variable]: readonly [EffectReference, CapabilityInstance]): EffectReference => ({ kind: "capability", loc, capability: effect.capability, ...effect.args === undefined ? {} : { args: effect.args }, ...isOwnVariable(variable, effect) ? {} : { name: requirementName(variable) } });
  return {
    effects: [...new Map(required.map((each) => [writtenId(each[1]), named(each)])).values()],
    capabilityArguments: handedOnce(required.flatMap(([effect, variable]) => handing(effect, variable, loc))),
  };
};
interface Instantiation { readonly typeArguments: readonly SyntaxType[]; readonly substitutions: Readonly<ReadonlyMap<string, SyntaxType>>; readonly nested: Readonly<ReadonlyMap<number, CapabilityInstance>> }
// A clause calls its method at the impl's type arguments.
// It requires what the method requires, under the names the with has them by, so the with hands them over as evidence and the clause captures nothing.
const inlineClause = (method: Readonly<ImplDefinition["methods"][number]>, instantiation: Instantiation & { readonly aborts: boolean; readonly declared: Declared }, supply: Readonly<Supply>): Comput => {
  const { loc } = supply;
  const { typeArguments, substitutions, nested } = instantiation;
  if (method.binding.type.kind !== "function") { return fail(loc, "internal error: an impl method is not a function"); }
  const signature = threaded(method.binding.type);
  const { effects, capabilityArguments } = clauseRequirements(substituteEffects(methodEffects(supply.effects, method.binding), substitutions).map((effect) => [effect, instantiation.declared.has(writtenId(effect)) ? effectInstance(effect, loc) : passed(effect, nested, supply)] as const), loc);
  const parameters: readonly { readonly loc: Loc; readonly name: string; readonly type: SyntaxType }[] = signature.parameters.map((type, index) => ({ loc, name: `x${index}`, type: substitute(lowerType(type, loc), substitutions) }));
  const body: Comput = { kind: "call", loc, callee: { kind: "name", loc, name: method.binding.name }, typeArguments, capabilityArguments, arguments: parameters.map((parameter) => ({ kind: "name", loc, name: parameter.name })) };
  // The clause aborts as its method does, which only an fn! operation allows.
  const aborts = instantiation.aborts && effects.some((effect) => supply.aborting.has(effect.capability));
  return { kind: "function", loc, aborts, typeParameters: [], effects, parameters, result: { kind: "return", loc, value: substitute(lowerType(signature.result, loc), substitutions) }, body };
};

// The value an abort ends a with with: the impl's value, and after it the values its block's places had before it.
const aborted = (value: Value, { carried, loc }: Pick<Supply, "carried" | "loc">): Value => carried === undefined ? value : { kind: "tuple", loc, items: [value, ...carried] };
// An impl that may abort raises core's Abort at its abort type; the with binds raise's clause, which aborts to it, before
// The impl, so the impl's clauses receive it as they receive the impls they require.
const supplyAbort = (abort: SyntaxType, supply: Readonly<Supply>): readonly [number, CapabilityInstance] => {
  const { loc } = supply;
  const name = handlerName(supply.used);
  const raise: Comput = { kind: "function", loc, aborts: true, typeParameters: [], effects: [], parameters: [{ loc, name: "value", type: abort }], result: { kind: "return", loc, value: { kind: "name", loc, name: "!", args: [] } }, body: { kind: "abort", loc, value: aborted({ kind: "name", loc, name: "value" }, supply) } };
  const instance = { capability: "AbortWith", args: [abort] };
  supply.addEntry({ kind: "handlerEntry", loc, bindings: [{ loc, name, ...instance }], handler: { kind: "handler", loc, result: supply.result, capabilities: [{ loc, ...instance, entries: [{ loc, tag: "raise", value: raise }] }] } });
  return [writtenId({ loc, ...instance }), namedInstance(name, loc)];
};

// The variable the with that chose an impl bound its handler to, around the computation.
const chosenVariable = (resolution: Readonly<Resolution>, supply: Readonly<Supply>): CapabilityInstance => variableIn(supply.runtime, lowerCapability(resolution.instance, supply.loc));

// An impl written in a with has its clauses written here; they abort to this with directly.
const writtenClause = (method: InlineMethod, operation: ClauseOperation, supply: Readonly<Supply>): Comput => {
  const { loc } = supply;
  if (supply.inline === undefined) { return { kind: "return", loc, value: { kind: "tuple", loc, items: [] } }; }
  if (writes(method.body)) { return fail(method.loc, "a fn of an impl written in a with does not yet write mut or let places"); }
  return supply.inline(method, operation);
};
// The clauses of the handler for a resolution's impl. An impl that may abort first has the with bind raise, which its
// Clauses receive among the impls they require.
const resolutionClauses = (resolution: Readonly<Resolution>, instantiation: Instantiation, supply: Readonly<Supply>): readonly { readonly loc: Loc; readonly tag: string; readonly value: Comput }[] => {
  const { impl } = resolution;
  const { loc } = supply;
  const aborting = new Set(resolution.instance.definition.operations.flatMap((operation) => operation.aborts ? [operation.name] : []));
  if (impl.inline !== undefined) { return impl.inline.map((method) => ({ loc, tag: method.operation, value: writtenClause(method, { aborts: aborting.has(method.operation), declared: declaredEffects(resolution.instance, method.operation, loc) }, supply) })); }
  const abort = impl.abort === undefined ? undefined : substitute(lowerType(impl.abort, loc), instantiation.substitutions);
  const nested = abort === undefined ? instantiation.nested : new Map([...instantiation.nested, supplyAbort(abort, supply)]);
  return impl.methods.map((method) => ({ loc, tag: method.operation, value: inlineClause(method, { ...instantiation, nested, aborts: aborting.has(method.operation), declared: declaredEffects(resolution.instance, method.operation, loc) }, supply) }));
};

// Binds a fresh capability variable to a handler for the resolution's impl, after the impls it requires.
// The handler is written at the with rather than made by the impl's builder, so it captures nothing and the targets can keep it static.
const supplyResolution = (resolution: Readonly<Resolution>, supply: Readonly<Supply>): CapabilityInstance => {
  const { impl } = resolution;
  const { loc } = supply;
  const typeArguments = resolution.typeArguments.map((type: Type) => lowerType(type, loc));
  const substitutions = new Map(impl.typeParameters.map((parameter, index) => [parameter.name, typeArguments[index]]));
  const nested = new Map(resolution.requirements.flatMap((requirement) => requirement === undefined ? [] : [[writtenId(lowerCapability(requirement.instance, loc)), requirement.chosen === true ? chosenVariable(requirement, supply) : supplyResolution(requirement, supply)] as const]));
  const entries = resolutionClauses(resolution, { typeArguments, substitutions, nested }, supply);
  const name = handlerName(supply.used);
  const { capability, args } = lowerCapability(resolution.instance, loc);
  supply.addEntry({ kind: "handlerEntry", loc, bindings: [{ loc, name, capability, ...args === undefined ? {} : { args } }], handler: { kind: "handler", loc, result: supply.result, capabilities: [{ loc, capability, ...args === undefined ? {} : { args }, entries }] } });
  return namedInstance(name, loc);
};

// The handler a call or a with builds for an impl lives only through it, so what it returns may not hold the handler.
const requireUnheld = (built: Readonly<Call | Block>, { held, heldInClosures }: Pick<SupplyContext, "held" | "heldInClosures">): void => {
  const resolutions = built.kind === "call" ? built.instances.filter((resolution) => resolution.chosen !== true) : built.chosen ?? [];
  if (resolutions.length === 0 || held === undefined) { return; }
  const keys = new Set(held().map((effect) => writtenId(effect)));
  const kept = new Set(heldInClosures?.().map((effect) => writtenId(effect)));
  const escaping = resolutions.find((resolution) => keys.has(writtenId(lowerCapability(resolution.instance, built.loc))) || (resolution.impl.abort !== undefined || resolution.impl.inline !== undefined) && kept.has(writtenId(lowerCapability(resolution.instance, built.loc))));
  const where = built.kind === "call" ? "an impl meets only for the call; meet it around the value with a with or a bound" : "the with meets only in its block";
  if (escaping !== undefined) { fail(built.loc, `the ${built.kind === "call" ? "call" : "with's block"} returns a value that holds {${typeName(escaping.instance)}}, which ${where}`); }
};
// A computation whose requirements impls meet runs inside a with that builds them; what it calls receives each by its variable.
const suppliedAt = (resolutions: readonly Resolution[], at: Readonly<Pick<Supply, "loc" | "result">>, context: Readonly<SupplyContext>): Supplied => {
  const entries: WithEntry[] = [];
  const enclosing: EffectReference[] = [];
  const supply: Supply = { ...context, loc: at.loc, result: at.result, addEntry: (entry) => { entries.push(entry); }, requireEnclosing: (effect) => { enclosing.push(effect); } };
  const names = resolutions.map((resolution) => [writtenId(lowerCapability(resolution.instance, at.loc)), resolution.chosen === true ? chosenVariable(resolution, supply) : supplyResolution(resolution, supply)] as const);
  const runtime = names.length === 0 ? context.runtime : new Map([...context.runtime ?? [], ...names]);
  return { runtime, enclosing, wrap: (body) => entries.length === 0 ? body : { kind: "with", loc: at.loc, entries, body } };
};
// The with's result is the call's, at the locality the call's value has: an impl may hand back an argument held in a cell.
const suppliedCall = (call: Readonly<Call>, context: Readonly<SupplyContext>, result: SyntaxType = lowerType(call.type, call.loc)): Supplied => { requireUnheld(call, context); return suppliedAt(call.instances, { loc: call.loc, result }, context); };
// A with's block runs inside an LMIR with that builds the impls it chose, as a call's are built, and its calls pass them on.
// The with's result is the slot the block fills: a closure the block returns is a box there.
const suppliedBlock = (block: Readonly<Block>, context: Readonly<SupplyContext>, result: SyntaxType = lowerType(block.type, block.loc)): Supplied => { requireUnheld(block, context); return suppliedAt(block.chosen ?? [], { loc: block.loc, result }, context); };
// The variables in scope that a fn takes its requirements from.
interface Around { readonly runtime?: Runtime; readonly held?: Runtime; readonly functionRuntime?: Runtime }
// What a fn written in a with finds around it: an instance its operation declares is what the performer hands it, not the
// One of a with around.
const besideDeclared = ({ runtime, held, functionRuntime }: Around, declared: Declared): Around => {
  const beside = (variables: Runtime): Runtime => variables === undefined ? undefined : new Map([...variables].filter(([id]: readonly [number, unknown]) => !declared.has(id)));
  return { runtime: beside(runtime), held: beside(held), functionRuntime: beside(functionRuntime) };
};
// The handlers of a block's withs that chose an impl that may abort or wrote one in place, with those of the withs around:
// A closure made in their scope holds them rather than rebuilding the impl.
const heldHandlers = (block: Readonly<Block>, runtime: Runtime, outer: Runtime): Runtime => {
  const kept = (block.chosen ?? []).filter(({ impl }) => impl.abort !== undefined || impl.inline !== undefined).flatMap(({ instance }) => {
    const handler = writtenId({ loc: block.loc, capability: capabilityName(instance.definition), ...instance.arguments.length === 0 ? {} : { args: instance.arguments.map((argument) => lowerType(argument, block.loc)) } });
    const variable = runtime?.get(handler);
    return variable === undefined ? [] : [[handler, variable] as const];
  });
  return kept.length === 0 ? outer : new Map([...outer ?? [], ...kept]);
};

// What `abort v` does with v: in a clause written in the with it aborts to the with directly; elsewhere it raises core's
// Abort, whose clause the with that chose the impl installed.
const abortStep = (expression: Readonly<Abort>, { runtime, carried }: { readonly runtime: Runtime; readonly carried: readonly Value[] | undefined }): ((value: Value) => Comput) => {
  const { loc } = expression;
  if (expression.direct) { return (value) => ({ kind: "abort", loc, value: aborted(value, { carried, loc }) }); }
  const effect = abortEffect(expression);
  const variable = variableIn(runtime, effect);
  const target = isOwnVariable(variable, effect) ? { capability: effect.capability, args: effect.args } : { capability: variable.capability, ...variable.args === undefined ? {} : { args: variable.args } };
  return (value) => ({ kind: "perform", loc, ...target, tag: "raise", arguments: [value] });
};

// A perform names its cap instance, or the variable a with bound the instance's impl to.
const performTarget = (binding: Binding, typeArguments: readonly Type[], { loc, runtime }: { readonly loc: Loc; readonly runtime: Runtime }): { readonly capability: string; readonly args?: readonly SyntaxType[] } => {
  const effect = operationEffect(binding, typeArguments, loc);
  const variable = variableIn(runtime, effect);
  return isOwnVariable(variable, effect) ? performedInstance(binding, typeArguments, loc) : { capability: variable.capability, ...variable.args === undefined ? {} : { args: variable.args } };
};

// The caps an operation declares, at the perform's type arguments, each passed by the variable a with bound it to:
// `u8.try_from(x)` hands its clause the Raise[TryFromIntError] the with around it chose.
const performCapabilities = (binding: Binding, typeArguments: readonly Type[], { loc, runtime }: { readonly loc: Loc; readonly runtime: Runtime }): readonly CapabilityArgument[] => {
  const definition = binding.capability;
  const operation = definition?.operations.find((candidate) => candidate.name === binding.name);
  if (definition === undefined || operation === undefined) { return []; }
  const substitutions = new Map(definition.typeParameters.map((parameter, index): readonly [string, SyntaxType] => [parameter.name, lowerType(typeArguments[index] ?? parameter, loc)]));
  return handedOnce(substituteEffects(operationEffects(definition, operation.signature.effects, loc), substitutions).flatMap((effect) => {
    const variable = runtime?.get(writtenId(effect));
    return variable === undefined ? [] : handing(effect, variable, loc);
  }));
};

// An operation whose one instance an unnamed impl meets, when that impl has no requirements and does not abort, calls the
// Impl's fn directly at the impl's type arguments: the handler a with would build for it only calls that fn, as `a + b` on
// I32 calls core's i32 add. A direct call gives a generic impl's fn capture variables, so `Vec#{L.c(1, L.n)}` pushes a cell.
const directMethod = (call: Readonly<Call>): { readonly binding: Binding; readonly typeArguments: readonly Type[] } | undefined => {
  const { callee, instances } = call;
  const [resolution] = instances;
  if (callee.kind !== "reference" || callee.binding.kind !== "operation" || instances.length !== 1 || resolution.chosen === true) { return undefined; }
  const { impl } = resolution;
  if (impl.inline !== undefined || impl.abort !== undefined || resolution.requirements.length > 0 || resolution.instance.definition !== callee.binding.capability) { return undefined; }
  const binding = impl.methods.find((method) => method.operation === callee.binding.name)?.binding;
  return binding === undefined ? undefined : { binding, typeArguments: resolution.typeArguments };
};
// The call passes the fn what it requires by the names the enclosing function has them under, as a clause would.
// The fn's requirements are at the call's type arguments.
const directCapabilities = ({ binding, typeArguments }: NonNullable<ReturnType<typeof directMethod>>, { effects, runtime, boxed, loc }: Pick<SupplyContext, "effects" | "runtime"> & { readonly boxed: boolean | undefined; readonly loc: Loc }): readonly CapabilityArgument[] => {
  const parameters = binding.type.kind === "function" ? binding.type.typeParameters : [];
  const required = substituteEffects(methodEffects(effects, binding), new Map(parameters.map((parameter, index) => [parameter.name, lowerType(typeArguments[index] ?? parameter, loc)])));
  // A closure captured each variable, and has no requirement of its own to meet one by.
  return handedOnce(required.flatMap((effect) => boxed === true ? [argumentFor(effect, variableIn(runtime, effect), loc)] : handing(effect, variableIn(runtime, effect), loc)));
};

export { abortStep, besideDeclared, directCapabilities, directMethod, heldHandlers, performCapabilities, performTarget, suppliedBlock, suppliedCall };
export type { ClauseOperation };
