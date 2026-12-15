import type { CapUse, OptNode, Part } from "#src/optimize/language.ts";
import { nowhere, writtenForm } from "#src/optimize/language.ts";
import type { CapabilityArgument } from "#src/syntax.ts";
import type { Slot } from "#src/egraph/egraph.ts";
import { namedInstance } from "#src/effects/arguments.ts";

// The capability arguments a call or perform writes for the effects its slots fill: a named effect by its name, an
// Unnamed one only when the variable is not the one the effect set holds for its written form, which fills it when
// Nothing is written.
const capabilityArgumentsOf = (caps: readonly CapUse[], { references, implicit }: { readonly references: readonly string[]; readonly implicit: readonly (string | undefined)[] }): readonly CapabilityArgument[] => caps.flatMap((cap, index): readonly CapabilityArgument[] => {
  const reference = references.at(index) ?? cap.written;
  if (cap.name === undefined && implicit.at(index) === cap.written) { return []; }
  const target = cap.name === undefined ? cap.instance : namedInstance(cap.name, nowhere);
  return [{ target, variable: reference === cap.written ? cap.instance : namedInstance(reference, nowhere), loc: nowhere }];
});

// The written form the effect set holds the slot for, if it holds it.
const implicitForm = (implicit: Readonly<ReadonlyMap<string, Slot>>, slot: Slot): string | undefined => {
  for (const [form, held] of implicit) {
    if (held === slot) { return form; }
  }
  return undefined;
};

// The slots a node's parts bind, outermost first, down the chain of binders the parts open.
const boundSlots = (parts: readonly Part[]): readonly Slot[] => parts.flatMap((part) => part.kind === "bind" ? [part.slot, ...boundSlots(part.body)] : []);

// A function's own unnamed effects, each the slot it fills it from or the binder it opens for it.
const functionImplicit = (node: Readonly<OptNode>): ReadonlyMap<string, Slot> => {
  if (node.source.kind !== "function") { return new Map(); }
  const references = node.parts.flatMap((part) => part.kind === "slot" ? [part.slot] : []);
  const binders = boundSlots(node.parts);
  return new Map(node.source.effects.flatMap((effect, index) => {
    const filled = node.slotted.at(index) === true;
    const position = node.slotted.slice(0, index).filter((other) => other === filled).length;
    const slot = filled ? references.at(position) : binders.at(position);
    return effect.name === undefined && slot !== undefined ? [[writtenForm(effect.capability, effect.args), slot] as const] : [];
  }));
};

// The effect set inside a with: an unnamed binding stands for its form where the set around holds it.
const withImplicit = (node: Readonly<OptNode>, around: Readonly<ReadonlyMap<string, Slot>>): ReadonlyMap<string, Slot> => {
  if (node.source.kind !== "with") { return around; }
  const binders = boundSlots(node.parts);
  // A join's name binds no capability, so its form is none.
  const bindings = node.source.entries.flatMap((entry): readonly (readonly [string, string | undefined])[] => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => [binding.name, writtenForm(binding.capability, binding.args)] as const) : [[entry.name, undefined]]);
  const unnamed = bindings.flatMap(([name, form], index) => { const slot = binders.at(index); return slot !== undefined && around.has(name) && name === form ? [[name, slot] as const] : []; });
  return new Map([...around, ...unnamed]);
};

// The effect set inside the node, by written form, as the encoder builds it: a function's own unnamed effects, none in
// A thunk, and a with's unnamed binding over the form it binds; any other node keeps the set around it.
const implicitInside = (node: Readonly<OptNode>, around: Readonly<ReadonlyMap<string, Slot>>): ReadonlyMap<string, Slot> => {
  if (node.source.kind === "thunk") { return new Map(); }
  if (node.source.kind === "function") { return functionImplicit(node); }
  return withImplicit(node, around);
};

export { capabilityArgumentsOf, implicitForm, implicitInside };
