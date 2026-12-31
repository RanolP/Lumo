import type { CapUse, OptNode, Part } from "#src/optimize/language.ts";
import type { CapabilityArgument, CapabilityInstance } from "#src/syntax.ts";
import { namedInstance, writtenId } from "#src/effects/variables.ts";
import type { Slot } from "#src/egraph/egraph.ts";
import { nowhere } from "#src/optimize/language.ts";

// The capability arguments a call or perform writes for the effects its slots fill: a named effect by its name, an
// Unnamed one only when the variable is not the one a left-out slot of its instance takes, which fills it when nothing
// Is written.
// Two unnamed ones the type arguments made one instance are handed by one argument; were they handed two variables, both
// Stay for the checker to refuse.
const capabilityArgumentsOf = (caps: readonly CapUse[], { references, implicit }: { readonly references: readonly CapabilityInstance[]; readonly implicit: readonly boolean[] }): readonly CapabilityArgument[] => {
  const handed = new Map<number, number>();
  return caps.flatMap((cap, index): readonly CapabilityArgument[] => {
    const variable = references.at(index) ?? cap.instance;
    const target = cap.name === undefined ? cap.instance : namedInstance(cap.name, nowhere);
    const own = cap.name === undefined && implicit.at(index) === true && writtenId(variable) === writtenId(cap.instance);
    if (own || handed.get(writtenId(target)) === writtenId(variable)) { return []; }
    handed.set(writtenId(target), writtenId(variable));
    return [{ target, variable, loc: nowhere }];
  });
};

// The slots a node's parts bind, outermost first, down the chain of binders the parts open.
const boundSlots = (parts: readonly Part[]): readonly Slot[] => parts.flatMap((part) => part.kind === "bind" ? [part.slot, ...boundSlots(part.body)] : []);

// A function's own unnamed effects, each the slot it fills it from or the binder it opens for it.
const functionImplicit = (node: Readonly<OptNode>): ReadonlySet<Slot> => {
  if (node.source.kind !== "function") { return new Set(); }
  const references = node.parts.flatMap((part) => part.kind === "slot" ? [part.slot] : []);
  const binders = boundSlots(node.parts);
  return new Set(node.source.effects.flatMap((effect, index) => {
    const filled = node.slotted.at(index) === true;
    const position = node.slotted.slice(0, index).filter((other) => other === filled).length;
    const slot = filled ? references.at(position) : binders.at(position);
    return effect.name === undefined && slot !== undefined ? [slot] : [];
  }));
};

// The variables a left-out slot takes inside the node, as the encoder builds them: a function's own unnamed effects,
// None in a thunk; any other node keeps those around it.
const implicitInside = (node: Readonly<OptNode>, around: Readonly<ReadonlySet<Slot>>): ReadonlySet<Slot> => {
  if (node.source.kind === "thunk") { return new Set(); }
  return node.source.kind === "function" ? functionImplicit(node) : around;
};

export { capabilityArgumentsOf, implicitInside };
