import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import type { BundleEntry, CapabilityArgument, EffectReference } from "#src/syntax.ts";
import type { CapUse, Instance, NodeScene, Part } from "#src/optimize/language.ts";
import type { Of, Scope, Step } from "#src/optimize/encode-scope.ts";
import { bindAround, capUseOf, childPart, slotPart, writtenForm } from "#src/optimize/language.ts";
import { bindCapabilities, bindNames, children, effectKey, effectsScope, instanceOf, opaque } from "#src/optimize/encode-scope.ts";
import { allocatorName } from "#src/effects/demand.ts";
import { freshSlot } from "#src/egraph/egraph.ts";
import { substituteEffects } from "#src/types/substitute.ts";
import { variableName } from "#src/effects/arguments.ts";

// The slot that fills an effect the callee or operation takes: a named one from the argument of its name, an unnamed
// One from the argument written under its form or else from the effect set, as the checker resolves it
// (typing/call-capabilities.ts). Undefined when it has no slot in scope.
const capUse = (scope: Scope, effect: Readonly<EffectReference>, written: readonly CapabilityArgument[]): { readonly slot: Slot; readonly cap: CapUse } | undefined => {
  const form = writtenForm(effect.capability, effect.args);
  const argument = written.find(({ target }) => effect.name === undefined ? writtenForm(target.capability, target.args) === form : target.args === undefined && target.capability === effect.name);
  if (effect.name !== undefined && argument === undefined) { return undefined; }
  const slot = argument === undefined ? scope.implicit.get(form) : scope.capability.get(variableName(argument));
  return slot === undefined ? undefined : { slot, cap: capUseOf(effect, slot === scope.implicit.get(form)) };
};

// Each effect the callee or operation takes as the slot that fills it, or undefined when one has none.
const capUses = (step: Step, effects: readonly EffectReference[], written: readonly CapabilityArgument[]): { readonly parts: readonly Part[]; readonly caps: readonly CapUse[] } | undefined => {
  const uses = effects.map((effect) => capUse(step.scope, effect, written));
  const found = uses.flatMap((use) => use === undefined ? [] : [use]);
  return found.length === uses.length ? { parts: found.map(({ slot }) => slotPart(slot)), caps: found.map(({ cap }) => cap) } : undefined;
};

// A capability argument names a variable in scope; one that names none stays data.
const slottedArguments = (step: Step, written: readonly CapabilityArgument[]): { readonly parts: readonly Part[]; readonly slotted: readonly boolean[] } => {
  const slots = written.map((argument) => step.scope.capability.get(variableName(argument)));
  return { parts: slots.flatMap((slot) => slot === undefined ? [] : [slotPart(slot)]), slotted: slots.map((slot) => slot !== undefined) };
};

// The operation's effects at the performed instance's type arguments.
const operationEffects = (step: Step, instance: Instance, tag: string): readonly EffectReference[] | undefined => {
  const signature = step.encoding.operation?.(instance.capability, tag);
  if (signature === undefined) { return undefined; }
  const substitutions = new Map(signature.parameters.flatMap((parameter, index) => instance.args?.slice(index, index + 1).map((type) => [parameter, type] as const) ?? []));
  return substituteEffects(signature.effects, substitutions);
};

const encodePerform = (term: Of<"perform">, step: Step): AppliedId => {
  const key = term.args === undefined ? term.capability : writtenForm(term.capability, term.args);
  const performed = step.scope.capability.get(key);
  const instance = performed === undefined ? undefined : step.scope.instance.get(performed) ?? instanceOf({ ...term, kind: "capability" });
  const effects = instance === undefined ? undefined : operationEffects(step, instance, term.tag);
  const uses = effects === undefined ? undefined : capUses(step, effects, term.capabilityArguments ?? []);
  if (performed === undefined || instance === undefined || uses === undefined) { return step.add(term, children(step, term.arguments), opaque(step, true)); }
  return step.add(term, [slotPart(performed), ...uses.parts, ...children(step, term.arguments)], { caps: uses.caps, performed: instance });
};

// What fills an effect of a clause of a handler installed here (with-handlers.ts, requiredEvidence): a named effect
// From the variable of its name where the handler is installed, an unnamed one the clause requires beyond what its
// Operation declares from the variable of its written form there. A function's other effects are what its call hands, so
// Each binds a fresh variable.
const filledBy = (step: Step, effect: Readonly<EffectReference>, requirements: Readonly<ReadonlySet<string>> | undefined): Slot | undefined => {
  if (requirements === undefined) { return undefined; }
  if (effect.name !== undefined) { return step.scope.capability.get(effect.name); }
  const form = writtenForm(effect.capability, effect.args);
  return requirements.has(form) ? step.scope.capability.get(form) : undefined;
};

const encodeFunction = (term: Of<"function">, step: Step, requirements?: Readonly<ReadonlySet<string>>): AppliedId => {
  const filled = term.effects.map((effect) => filledBy(step, effect, requirements));
  const fresh = term.effects.filter((_effect, index) => filled.at(index) === undefined);
  const effects = bindCapabilities(step.scope, fresh.map((effect) => [effectKey(effect), instanceOf(effect)] as const));
  const own = term.effects.map((effect, index) => [effect, filled.at(index) ?? effects.slots.at(fresh.indexOf(effect)) ?? freshSlot()] as const);
  const parameters = bindNames(effectsScope(effects.scope, own), "value", term.parameters.map((parameter) => parameter.name));
  const references = filled.flatMap((slot) => slot === undefined ? [] : [slotPart(slot)]);
  const parts = [...references, ...bindAround([...effects.slots, ...parameters.slots], [childPart(step.term(term.body, parameters.scope))])];
  return step.add(term, parts, { hints: [...fresh.map((effect) => effectKey(effect)), ...term.parameters.map((parameter) => parameter.name)], exact: [...fresh.map((effect) => effect.name === undefined), ...term.parameters.map(() => false)], slotted: filled.map((slot) => slot !== undefined) });
};

// The Alloc a thunk, roll or handler builds its cell from, when it builds one: the variable the name Alloc is.
const allocation = (step: Step, built: readonly Part[], builds: boolean): { readonly parts: readonly Part[]; readonly scene: NodeScene } => {
  const allocator = builds ? step.scope.capability.get(allocatorName) : undefined;
  return allocator === undefined ? { parts: built, scene: {} } : { parts: [slotPart(allocator), ...built], scene: { allocates: true } };
};

// A clause's requirements, the unnamed effects beyond what its operation declares, by written form, and whether the
// Encoder can follow its effects: a handler installed in place fills them from the with's scope, a handler built as a
// Value where it is installed, which the encoder cannot see.
const clauseRequirements = (step: Step, entry: Readonly<BundleEntry>, scene: { readonly instance: Instance; readonly installed: boolean }): { readonly requirements: ReadonlySet<string> | undefined; readonly hidden: boolean } => {
  if (entry.value.kind !== "function") { return { requirements: undefined, hidden: false }; }
  const declared = operationEffects(step, scene.instance, entry.tag);
  if (declared === undefined || !scene.installed) { return { requirements: undefined, hidden: entry.value.effects.length > 0 }; }
  const forms = new Set(declared.map((effect) => writtenForm(effect.capability, effect.args)));
  const unnamed = entry.value.effects.flatMap((effect) => effect.name === undefined ? [writtenForm(effect.capability, effect.args)] : []);
  const requirements = new Set(unnamed.filter((form) => !forms.has(form)));
  const named = entry.value.effects.flatMap((effect) => effect.name === undefined ? [] : [effect.name]);
  return { requirements, hidden: [...requirements, ...named].some((name) => !step.scope.capability.has(name)) };
};

const encodeHandler = (term: Of<"handler">, step: Step, installed: boolean): AppliedId => {
  const clauses = term.capabilities.flatMap((capability) => capability.entries.map((entry): { readonly hidden: boolean; readonly clause: AppliedId } => {
    const { requirements, hidden } = clauseRequirements(step, entry, { instance: instanceOf({ ...capability, kind: "capability" }), installed });
    return { hidden, clause: entry.value.kind === "function" ? encodeFunction(step.retypeFunction(entry.value), step, requirements) : step.term(entry.value, step.scope) };
  }));
  const built = allocation(step, clauses.map(({ clause }) => childPart(clause)), clauses.some(({ clause }) => step.captures(clause)));
  return step.add(term, built.parts, { ...built.scene, ...opaque(step, clauses.some(({ hidden }) => hidden)) });
};

// The scope inside a with: its bindings, an unnamed one standing for its form in the effect set, and its joins.
const withScope = (term: Of<"with">, scope: Scope): { readonly inner: Scope; readonly slots: readonly Slot[] } => {
  const bound = term.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => [binding.name, instanceOf({ ...binding, kind: "capability" })] as const) : []);
  const bindings = bindCapabilities(scope, bound);
  const unnamed = bound.flatMap(([name, instance], index) => { const slot = bindings.slots.at(index); return slot !== undefined && scope.implicit.has(name) && name === writtenForm(instance.capability, instance.args) ? [[name, slot] as const] : []; });
  const joins = bindNames({ ...bindings.scope, implicit: new Map([...scope.implicit, ...unnamed]) }, "join", term.entries.flatMap((entry) => entry.kind === "joinEntry" ? [entry.name] : []));
  const slots = term.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => bindings.scope.capability.get(binding.name) ?? freshSlot()) : [joins.scope.join.get(entry.name) ?? freshSlot()]);
  return { inner: joins.scope, slots };
};

const encodeWith = (term: Of<"with">, step: Step): AppliedId => {
  const { inner, slots } = withScope(term, step.scope);
  const entries = term.entries.map((entry): Part => {
    if (entry.kind === "handlerEntry") { return childPart(entry.handler.kind === "handler" ? encodeHandler(step.retypeHandler(entry.handler), { ...step, scope: inner }, true) : step.term(entry.handler, inner)); }
    const parameters = bindNames(inner, "value", entry.parameters.map((parameter) => parameter.name));
    const body = childPart(step.term(entry.joinBody, parameters.scope));
    return bindAround(parameters.slots, [body]).at(0) ?? body;
  });
  const parameterHints = term.entries.flatMap((entry) => entry.kind === "joinEntry" ? entry.parameters.map((parameter) => parameter.name) : []);
  const outer = term.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => binding.name) : [entry.name]);
  const body = childPart(step.term(term.body, inner));
  // A handler entry not written in place is built where the encoder cannot see what it requires.
  const hidden = term.entries.some((entry) => entry.kind === "handlerEntry" && entry.handler.kind !== "handler");
  return step.add(term, bindAround(slots, [...entries, body]), { hints: [...outer, ...parameterHints], ...opaque(step, hidden) });
};

// The effects a call hands its callee: a known global's or a function written in place, at the call's type arguments.
const calleeEffects = (term: Of<"call">, step: Step): readonly EffectReference[] | undefined => {
  if (term.callee.kind === "function") { return term.callee.typeParameters.length === 0 ? term.callee.effects : undefined; }
  const callee = term.callee.kind === "name" && !step.scope.value.has(term.callee.name) ? step.encoding.signature?.(term.callee.name) : undefined;
  if (callee === undefined) { return undefined; }
  const substitutions = new Map(callee.typeParameters.flatMap((parameter, index) => term.typeArguments.slice(index, index + 1).map((type) => [parameter.name, type] as const)));
  return substituteEffects(callee.effects, substitutions);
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

export { allocation, encodeCall, encodeFunction, encodeHandler, encodePerform, encodeWith };
