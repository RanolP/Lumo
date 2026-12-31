import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import type { BundleEntry, CapabilityArgument, EffectReference, WithEntry } from "#src/syntax.ts";
import type { CapUse, Instance, NodeScene, Part, Term } from "#src/optimize/language.ts";
import { Labeler, scopeResolve } from "#src/optimize/type-labels.ts";
import type { Of, Scope, Step } from "#src/optimize/encode-scope.ts";
import { bindAround, capUseOf, childPart, slotPart, typePart } from "#src/optimize/language.ts";
import { bindCapabilities, bindNames, children, effectsScope, instanceOf, opaque } from "#src/optimize/encode-scope.ts";
import { nameId, requirementId, writtenId } from "#src/effects/variables.ts";
import { allocatorName } from "#src/effects/demand.ts";
import { effectInstance } from "#src/effects/arguments.ts";
import { freshSlot } from "#src/egraph/egraph.ts";
import { noAliases } from "#src/types/normalize.ts";
import { substituteEffects } from "#src/types/substitute.ts";

// The variable a left-out slot of the effect's instance takes, if the scope's own unnamed effects bind one.
const implicitSlot = (scope: Scope, effect: Readonly<EffectReference>): Slot | undefined => {
  const slot = scope.capability.get(writtenId(effect));
  return slot !== undefined && scope.implicit.has(slot) ? slot : undefined;
};

// The slot that fills an effect the callee or operation takes: a named one from the argument of its name, an unnamed
// One from the argument written for its instance or else from the variable a left-out slot takes, as the checker
// Resolves it (typing/call-capabilities.ts). Undefined when it has no slot in scope.
const capUse = (scope: Scope, effect: Readonly<EffectReference>, written: readonly CapabilityArgument[]): { readonly slot: Slot; readonly cap: CapUse } | undefined => {
  const id = requirementId(noAliases, effect);
  const argument = written.find(({ target }) => writtenId(target) === id);
  if (effect.name !== undefined && argument === undefined) { return undefined; }
  const slot = argument === undefined ? implicitSlot(scope, effect) : scope.capability.get(writtenId(argument.variable));
  return slot === undefined ? undefined : { slot, cap: capUseOf(effect, effect.name === undefined && slot === implicitSlot(scope, effect)) };
};

// Whether the arguments hand each target one variable. The type arguments a body is inlined at may make two of a call's
// Effects one instance, as a caller's Enc[A] and the Enc[i32] it chose itself at i32, which no argument then tells apart.
const oneVariableEach = (scope: Scope, written: readonly CapabilityArgument[]): boolean => {
  const slots = new Map(written.map(({ target, variable }) => [writtenId(target), scope.capability.get(writtenId(variable))] as const));
  return written.every(({ target, variable }) => slots.get(writtenId(target)) === scope.capability.get(writtenId(variable)));
};

// Each effect the callee or operation takes as the slot that fills it, or undefined when one has none or two are
// Handed as one instance.
const capUses = (step: Step, effects: readonly EffectReference[], written: readonly CapabilityArgument[]): { readonly parts: readonly Part[]; readonly caps: readonly CapUse[] } | undefined => {
  const uses = effects.map((effect) => capUse(step.scope, effect, written));
  const found = uses.flatMap((use) => use === undefined ? [] : [use]);
  return found.length === uses.length && oneVariableEach(step.scope, written) ? { parts: found.map(({ slot }) => slotPart(slot)), caps: found.map(({ cap }) => cap) } : undefined;
};

// A capability argument names a variable in scope; one that names none stays data.
const slottedArguments = (step: Step, written: readonly CapabilityArgument[]): { readonly parts: readonly Part[]; readonly slotted: readonly boolean[] } => {
  const slots = written.map((argument) => step.scope.capability.get(writtenId(argument.variable)));
  return { parts: slots.flatMap((slot) => slot === undefined ? [] : [slotPart(slot)]), slotted: slots.map((slot) => slot !== undefined) };
};

// The operation's effects at the performed instance's type arguments.
const operationEffects = (step: Step, instance: Instance, tag: string): readonly EffectReference[] | undefined => {
  const signature = step.encoding.operation?.(instance.capability, tag);
  if (signature === undefined) { return undefined; }
  const substitutions = new Map(signature.parameters.flatMap((parameter, index) => instance.args?.slice(index, index + 1).map((type) => [parameter, type] as const) ?? []));
  return substituteEffects(signature.effects, substitutions);
};

// The slot a perform goes through and the instance it stands for; none when it is not in scope.
const performedThrough = (term: Of<"perform">, step: Step): { readonly performed?: Slot; readonly instance?: Instance } => {
  const performed = step.scope.capability.get(writtenId(effectInstance(term, term.loc)));
  return performed === undefined ? {} : { performed, instance: step.scope.instance.get(performed) ?? instanceOf({ ...term, kind: "capability" }) };
};
const performedEffects = (term: Of<"perform">, step: Step): readonly EffectReference[] | undefined => {
  const { instance } = performedThrough(term, step);
  return instance === undefined ? undefined : operationEffects(step, instance, term.tag);
};
const encodePerform = (term: Of<"perform">, step: Step): AppliedId => {
  const { performed, instance } = performedThrough(term, step);
  const effects = performedEffects(term, step);
  const uses = effects === undefined ? undefined : capUses(step, effects, term.capabilityArguments ?? []);
  if (performed === undefined || instance === undefined || uses === undefined) { return step.add(term, children(step, term.arguments), opaque(step, true)); }
  return step.add(term, [slotPart(performed), ...uses.parts, ...children(step, term.arguments)], { caps: uses.caps, performed: instance });
};

// What fills an effect of a clause of a handler installed here (with-handlers.ts, requiredEvidence): a named effect
// From the variable of its name where the handler is installed, an unnamed one the clause requires beyond what its
// Operation declares from the variable its instance names there. A function's other effects are what its call hands,
// So each binds a fresh variable. Requirements are by variable number.
const filledBy = (step: Step, effect: Readonly<EffectReference>, requirements: Readonly<ReadonlySet<number>> | undefined): Slot | undefined => {
  if (requirements === undefined) { return undefined; }
  const id = requirementId(noAliases, effect);
  return effect.name !== undefined || requirements.has(id) ? step.scope.capability.get(id) : undefined;
};

// A function's types labeled where each is written: its effects' arguments around it, a parameter's type after the
// Effects and the parameters before it, the result after them all.
const labeledFunction = (term: Of<"function">, scopes: { readonly outer: Scope; readonly inner: Scope; readonly binders: readonly Slot[]; readonly parameters: readonly Slot[] }): { readonly term: Of<"function">; readonly references: readonly Slot[] } => {
  const labeler = new Labeler(scopes.binders);
  const before = (index: number): Scope => ({ ...scopes.inner, value: new Map([...scopes.inner.value, ...term.parameters.slice(0, index).map((parameter, position) => [parameter.name, scopes.parameters.at(position) ?? freshSlot()] as const)]) });
  const effects = term.effects.map((effect) => effect.args === undefined ? effect : { ...effect, args: effect.args.map((type) => labeler.type(type, scopeResolve(scopes.outer))) });
  const parameters = term.parameters.map((parameter, index) => ({ ...parameter, type: labeler.type(parameter.type, scopeResolve(before(index))) }));
  const result = labeler.type(term.result, scopeResolve(before(term.parameters.length)));
  return { term: { ...term, effects, parameters, result }, references: labeler.references };
};

const encodeFunction = (term: Of<"function">, step: Step, requirements?: Readonly<ReadonlySet<number>>): AppliedId => {
  const filled = term.effects.map((effect) => filledBy(step, effect, requirements));
  const fresh = term.effects.filter((_effect, index) => filled.at(index) === undefined);
  const effects = bindCapabilities(step.scope, fresh.map((effect) => [requirementId(noAliases, effect), instanceOf(effect)] as const));
  const own = term.effects.map((effect, index) => [effect, filled.at(index) ?? effects.slots.at(fresh.indexOf(effect)) ?? freshSlot()] as const);
  const inner = effectsScope(effects.scope, own);
  const parameters = bindNames(inner, "value", term.parameters.map((parameter) => parameter.name));
  const binders = [...effects.slots, ...parameters.slots];
  const labeled = labeledFunction(term, { outer: step.scope, inner, binders, parameters: parameters.slots });
  const parts = [...filled.flatMap((slot) => slot === undefined ? [] : [slotPart(slot)]), ...bindAround(binders, [childPart(step.term(term.body, parameters.scope))]), ...labeled.references.map((slot) => typePart(slot))];
  return step.addLabeled(labeled.term, parts, { hints: [...fresh.map((effect) => effect.name ?? effect.capability), ...term.parameters.map((parameter) => parameter.name)], exact: fresh.map((effect) => effect.name === undefined ? effectInstance(effect, effect.loc) : undefined), slotted: filled.map((slot) => slot !== undefined) });
};

// The Alloc a thunk, roll or handler builds its cell from, when it builds one: the variable the name Alloc is.
const allocation = (step: Step, built: readonly Part[], builds: boolean): { readonly parts: readonly Part[]; readonly scene: NodeScene } => {
  const allocator = builds ? step.scope.capability.get(nameId(allocatorName)) : undefined;
  return allocator === undefined ? { parts: built, scene: {} } : { parts: [slotPart(allocator), ...built], scene: { allocates: true } };
};

// A clause's requirements, the unnamed effects beyond what its operation declares, by variable number, and whether the
// Encoder can follow its effects: a handler installed in place fills them from the with's scope, a handler built as a
// Value where it is installed, which the encoder cannot see.
const clauseRequirements = (step: Step, entry: Readonly<BundleEntry>, scene: { readonly instance: Instance; readonly installed: boolean }): { readonly requirements: ReadonlySet<number> | undefined; readonly hidden: boolean } => {
  if (entry.value.kind !== "function") { return { requirements: undefined, hidden: false }; }
  const declared = operationEffects(step, scene.instance, entry.tag);
  if (declared === undefined || !scene.installed) { return { requirements: undefined, hidden: entry.value.effects.length > 0 }; }
  const operation = new Set(declared.map((effect) => writtenId(effect)));
  const unnamed = entry.value.effects.flatMap((effect) => effect.name === undefined ? [writtenId(effect)] : []);
  const requirements = new Set(unnamed.filter((id) => !operation.has(id)));
  const named = entry.value.effects.flatMap((effect) => effect.name === undefined ? [] : [nameId(effect.name)]);
  return { requirements, hidden: [...requirements, ...named].some((id) => !step.scope.capability.has(id)) };
};

const encodeHandler = (term: Of<"handler">, step: Step, installed: boolean): AppliedId => {
  const clauses = term.capabilities.flatMap((capability) => capability.entries.map((entry): { readonly hidden: boolean; readonly clause: AppliedId } => {
    // The clause's requirements are told from its operation's effects at the type arguments its handler already has.
    const value = entry.value.kind === "function" ? step.retypeFunction(entry.value) : entry.value;
    const { requirements, hidden } = clauseRequirements(step, { ...entry, value }, { instance: instanceOf({ ...capability, kind: "capability" }), installed });
    return { hidden, clause: value.kind === "function" ? encodeFunction(value, step, requirements) : step.term(value, step.scope) };
  }));
  const built = allocation(step, clauses.map(({ clause }) => childPart(clause)), clauses.some(({ clause }) => step.captures(clause)));
  return step.add(term, built.parts, { ...built.scene, ...opaque(step, clauses.some(({ hidden }) => hidden)) });
};

// The scope inside a with: its bindings, each a variable by its name (the checker lets none shadow a variable in
// Scope, so none is a variable a left-out slot takes), and its joins.
const withScope = (term: Of<"with">, scope: Scope): { readonly inner: Scope; readonly slots: readonly Slot[] } => {
  const bound = term.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => [nameId(binding.name), instanceOf({ ...binding, kind: "capability" })] as const) : []);
  const bindings = bindCapabilities(scope, bound);
  const joins = bindNames(bindings.scope, "join", term.entries.flatMap((entry) => entry.kind === "joinEntry" ? [entry.name] : []));
  const slots = term.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => bindings.scope.capability.get(nameId(binding.name)) ?? freshSlot()) : [joins.scope.join.get(entry.name) ?? freshSlot()]);
  return { inner: joins.scope, slots };
};

// A with's types labeled where each is written: a binding's arguments around the with, a join parameter's type inside
// It after the join's parameters before it. Its binders are its bindings and joins, then each join's parameters.
const labeledWith = (term: Of<"with">, scopes: { readonly outer: Scope; readonly inner: Scope; readonly binders: readonly Slot[]; readonly parameters: readonly (readonly Slot[])[] }): { readonly term: Of<"with">; readonly references: readonly Slot[] } => {
  const labeler = new Labeler(scopes.binders);
  const entries = term.entries.map((entry, index): WithEntry => {
    if (entry.kind === "handlerEntry") { return { ...entry, bindings: entry.bindings.map((binding) => binding.args === undefined ? binding : { ...binding, args: binding.args.map((type) => labeler.type(type, scopeResolve(scopes.outer))) }) }; }
    const slots = scopes.parameters.at(index) ?? [];
    const before = (position: number): Scope => ({ ...scopes.inner, value: new Map([...scopes.inner.value, ...entry.parameters.slice(0, position).map((parameter, earlier) => [parameter.name, slots.at(earlier) ?? freshSlot()] as const)]) });
    return { ...entry, parameters: entry.parameters.map((parameter, position) => ({ ...parameter, type: labeler.type(parameter.type, scopeResolve(before(position))) })) };
  });
  return { term: { ...term, entries }, references: labeler.references };
};

const encodeWith = (term: Of<"with">, step: Step): AppliedId => {
  const { inner, slots } = withScope(term, step.scope);
  const joins = term.entries.map((entry) => entry.kind === "joinEntry" ? bindNames(inner, "value", entry.parameters.map((parameter) => parameter.name)) : undefined);
  const entries = term.entries.map((entry, index): Part => {
    if (entry.kind === "handlerEntry") { return childPart(entry.handler.kind === "handler" ? encodeHandler(step.retypeHandler(entry.handler), step.within(inner), true) : step.term(entry.handler, inner)); }
    const parameters = joins.at(index) ?? { scope: inner, slots: [] };
    const body = childPart(step.term(entry.joinBody, parameters.scope));
    return bindAround(parameters.slots, [body]).at(0) ?? body;
  });
  const parameterSlots = joins.map((join) => join?.slots ?? []);
  const labeled = labeledWith(term, { outer: step.scope, inner, binders: [...slots, ...parameterSlots.flat()], parameters: parameterSlots });
  const parameterHints = term.entries.flatMap((entry) => entry.kind === "joinEntry" ? entry.parameters.map((parameter) => parameter.name) : []);
  const outer = term.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => binding.name) : [entry.name]);
  const body = childPart(step.term(term.body, inner));
  // A handler entry not written in place is built where the encoder cannot see what it requires.
  const hidden = term.entries.some((entry) => entry.kind === "handlerEntry" && entry.handler.kind !== "handler");
  return step.addLabeled(labeled.term, [...bindAround(slots, [...entries, body]), ...labeled.references.map((slot) => typePart(slot))], { hints: [...outer, ...parameterHints], ...opaque(step, hidden) });
};

// The effects a call hands its callee: a known global's or a function written in place, at the call's type arguments.
const calleeEffects = (term: Of<"call">, step: Step): readonly EffectReference[] | undefined => {
  if (term.callee.kind === "function") { return term.callee.typeParameters.length === 0 ? term.callee.effects : undefined; }
  const callee = term.callee.kind === "name" && !step.scope.value.has(term.callee.name) ? step.encoding.signature?.(term.callee.name) : undefined;
  if (callee === undefined) { return undefined; }
  const substitutions = new Map(callee.typeParameters.flatMap((parameter, index) => term.typeArguments.slice(index, index + 1).map((type) => [parameter.name, type] as const)));
  return substituteEffects(callee.effects, substitutions);
};

// The call or perform with an argument for each effect it leaves out, which its own variable fills. A body is encoded at
// The type arguments of the call it is inlined for, which would leave no telling which effect an argument was for.
const withEveryArgument = (term: Term, step: Step): Term => {
  if (term.kind !== "call" && term.kind !== "perform") { return term; }
  const written = term.capabilityArguments ?? [];
  const effects = (term.kind === "call" ? calleeEffects(term, step) : performedEffects(term, step)) ?? [];
  const left = effects.filter((effect) => effect.name === undefined && !written.some(({ target }) => writtenId(target) === writtenId(effect)));
  return { ...term, capabilityArguments: [...written, ...left.map((effect) => ({ target: effectInstance(effect, term.loc), variable: effectInstance(effect, term.loc), loc: term.loc }))] };
};

const encodeCall = (term: Of<"call">, step: Step): AppliedId => {
  const effects = calleeEffects(term, step);
  const uses = effects === undefined ? undefined : capUses(step, effects, term.capabilityArguments);
  const callee = term.callee.kind === "name" ? [] : children(step, [term.callee]);
  if (uses !== undefined) { return step.add(term, [...uses.parts, ...callee, ...children(step, term.arguments)], { caps: uses.caps }); }
  // A local or forced callee: its arguments name variables; what it takes unnamed resolves where it is called.
  const handed = slottedArguments(step, term.capabilityArguments);
  const local = term.callee.kind === "name" ? step.scope.value.get(term.callee.name) : undefined;
  const named = local === undefined ? [] : [slotPart(local)];
  const unknown = term.callee.kind === "name" && local === undefined;
  return step.add(term, [...handed.parts, ...term.callee.kind === "name" ? named : callee, ...children(step, term.arguments)], { slotted: [...handed.slotted, local !== undefined], ...opaque(step, local !== undefined || unknown || handed.slotted.includes(false)) });
};

export { allocation, encodeCall, encodeFunction, encodeHandler, encodePerform, encodeWith, withEveryArgument };
