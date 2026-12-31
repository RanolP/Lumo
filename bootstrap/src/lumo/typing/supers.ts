import type { CapabilityDefinition, CapabilityType, Type } from "#src/lumo/typing/types.ts";
import { TypeInference, fail, substitute } from "#src/lumo/typing/types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";

// A cap has its supers' operations as its own (lumo.typ, 상위 cap), so an instance of the cap holds an instance of each.

type Operation = CapabilityDefinition["operations"][number];

const instanceArguments = ({ definition, arguments: args }: CapabilityType): ReadonlyMap<CapabilityDefinition["typeParameters"][number], Type> => new Map(definition.typeParameters.map((parameter, index) => [parameter, args[index]]));

// The effects with the instances each holds after it, transitively. A held instance is left out when it is already there;
// A written effect is always kept.
const withSupers = (effects: readonly Type[]): readonly Type[] => {
  const found: Type[] = [];
  const types = new TypeInference();
  const visit = (effect: Type, written: boolean): void => {
    if (!written && [...found, ...effects].some((other) => types.equal(other, effect))) { return; }
    found.push(effect);
    if (effect.kind !== "capability") { return; }
    const replacements = instanceArguments(effect);
    for (const instance of effect.definition.supers) { visit(substitute(instance, replacements), false); }
  };
  for (const effect of effects) { visit(effect, true); }
  return found;
};

// The instances an instance holds, without itself: two paths to one super hold it once.
const superInstances = (instance: CapabilityType): readonly CapabilityType[] => withSupers([instance]).slice(1).flatMap((held) => held.kind === "capability" ? [held] : []);

// A cap's own instance, over its own type parameters.
const ownInstance = (definition: CapabilityDefinition): CapabilityType => ({ kind: "capability", definition, arguments: definition.typeParameters });

// An operation at an instance's arguments, whose first effect is the instance.
const operationAt = (instance: CapabilityType, operation: Operation): Operation["signature"] => {
  const signature = substitute(operation.signature, instanceArguments(instance));
  return signature.kind === "function" ? signature : fail(operation.loc, "internal error: an operation's signature is no function");
};

// The operations a cap takes from its supers, each requiring the cap itself. An operation's name is the cap's only one.
const inheritedOperations = (definition: CapabilityDefinition, loc: Loc): readonly Operation[] => {
  const own = ownInstance(definition);
  const names = new Set(definition.operations.map((operation) => operation.name));
  const inherit = (instance: CapabilityType, { name, loc: declared, parameterNames, trap, aborts, ...operation }: Operation): Operation => {
    if (names.has(name)) { return fail(loc, `cap ${definition.name} has two operations named ${name}`); }
    names.add(name);
    const signature = operationAt(instance, { name, loc: declared, parameterNames, trap, aborts, ...operation });
    return { name, loc: declared, parameterNames, trap, aborts, signature: { ...signature, effects: [own, ...signature.effects.slice(1)] }, inherited: true };
  };
  return superInstances(own).flatMap((instance) => instance.definition.operations.filter((operation) => operation.inherited !== true).map((operation) => inherit(instance, operation)));
};

export { inheritedOperations, operationAt, ownInstance, superInstances, withSupers };
