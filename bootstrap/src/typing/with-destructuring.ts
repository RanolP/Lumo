import { capabilityId, instanceFills } from "#src/types/equivalence.ts";
import { element, fail } from "#src/diagnostic.ts";
import type { Capabilities } from "#src/types/declarations.ts";
import type { CapabilityVariables } from "#src/effects/variables.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { HandlerType } from "#src/typing/with-scope.ts";
import type { TypedWithCapability } from "#src/typing/typed.ts";
import type { WithCapability } from "#src/syntax.ts";
import { allocators } from "#src/effects/demand.ts";
import { describeCapability } from "#src/types/describe.ts";
import { nameId } from "#src/effects/variables.ts";
import { requireCapabilityNames } from "#src/typing/context.ts";

// The capability variables a with binds, each to a cap instance its handler implements.
interface Bound {
  readonly capabilities: CapabilityVariables;
  readonly bindings: readonly TypedWithCapability[];
}

const requireVariableNames = (bindings: readonly WithCapability[], declared: Capabilities): void => {
  for (const binding of bindings) {
    if (declared.has(binding.name)) {fail(binding.loc, `'${binding.name}' is a capability name; bind the capability to a variable name`);}
  }
};

// A with binds its handler only by destructuring, which names every cap the handler implements exactly once (the handler is linear), each by a variable name that is not a cap name.
const requireWholeDestructuring = (bindings: readonly WithCapability[], handler: HandlerType, scene: { readonly context: CheckContext; readonly declared: Capabilities }): void => {
  const { context } = scene;
  requireVariableNames(bindings, scene.declared);
  for (const instance of handler.capabilities) {
    const id = capabilityId(context.aliases, instance);
    const named = bindings.filter((binding) => capabilityId(context.aliases, binding) === id);
    if (named.length === 0) {fail(bindings.at(0)?.loc ?? instance.loc, `the handler implements '${describeCapability(instance)}', which the destructuring does not name; a handler is destructured whole`);}
    if (named.length > 1) {fail(named[1].loc, `capability '${describeCapability(instance)}' is bound more than once; the handler provides it once`);}
  }
};

// The variables the bindings bind, each to the instance of the handler it names, holding what the handler captures.
const bindCapabilities = (bindings: readonly WithCapability[], handler: HandlerType, scene: { readonly context: CheckContext; readonly installed: readonly TypedWithCapability["installation"][]; readonly declared: Capabilities }): Bound => {
  const { context } = scene;
  requireWholeDestructuring(bindings, handler, scene);
  requireCapabilityNames(context, bindings);
  const capabilities = new Map(context.capabilities);
  const implemented = handler.capabilities.map((instance) => capabilityId(context.aliases, instance));
  const typed = bindings.map((binding): TypedWithCapability => {
    const position = implemented.indexOf(capabilityId(context.aliases, binding));
    if (position === -1 || !instanceFills(context.aliases, element(handler.capabilities, position, binding.loc), binding)) {fail(binding.loc, `handler does not implement capability '${describeCapability(binding)}'`);}
    if (capabilities.has(nameId(binding.name))) {fail(binding.loc, `duplicate capability variable '${binding.name}'`);}
    capabilities.set(nameId(binding.name), { ...binding, handlerCaptures: [...handler.captures, ...allocators(handler.effects)] });
    return { ...binding, installation: element(scene.installed, position, binding.loc) };
  });
  return { capabilities, bindings: typed };
};


// The body reaches each handled instance only by the variable name that binds it, and resolves that name to the evidence this with installs.
const handledContext = (context: CheckContext, scene: { readonly bound: Bound }): CheckContext => ({
  ...context,
  capabilities: scene.bound.capabilities,
  abortTargets: new Map([...context.abortTargets, ...scene.bound.bindings.map(({ name }): [number, number] => [nameId(name), context.boundaries.length])]),
  evidence: new Map([...context.evidence, ...scene.bound.bindings.map(({ name, installation }) => [nameId(name), { kind: "installed", installation }] as const)]),
});


export type { Bound };
export { bindCapabilities, handledContext };
