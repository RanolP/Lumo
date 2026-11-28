import type { Capabilities } from "#src/types/declarations.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { HandlerType } from "#src/typing/with-scope.ts";
import type { WithCapability } from "#src/syntax.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";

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
    const key = capabilityKey(context.aliases, instance);
    const named = bindings.filter((binding) => capabilityKey(context.aliases, binding) === key);
    if (named.length === 0) {fail(bindings.at(0)?.loc ?? instance.loc, `the handler implements '${describeCapability(instance)}', which the destructuring does not name; a handler is destructured whole`);}
    if (named.length > 1) {fail(named[1].loc, `capability '${describeCapability(instance)}' is bound more than once; the handler provides it once`);}
  }
};

export { requireWholeDestructuring };
