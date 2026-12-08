import type { Loc, Type } from "#src/syntax.ts";
import { abortsOf, assignable } from "#src/types/equivalence.ts";
import { capabilityAborts, requireAbortPath } from "#src/typing/clause.ts";
import { inCapabilityOrder, normalize } from "#src/types/normalize.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { Checker } from "#src/typing/elaboration.ts";
import { describe } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";

type HandlerType = Extract<Type, { readonly kind: "handler" }>;

// The handler type with its caps in the order the handler value's bundles have, which its written type does not decide.
const handlerType = (type: Type, scene: { readonly context: CheckContext; readonly environment: Checker["environment"] }, loc: Loc): HandlerType => {
  const { context, environment } = scene;
  const normalized = normalize(context.aliases, type);
  if (normalized.kind !== "handler") {fail(loc, "with requires a handler");}
  if (abortsOf(context.aliases, normalized, (capture) => context.clauses.includes(capture) || capabilityAborts(environment, context.capabilities.get(capture)?.capability))) {requireAbortPath(context, normalized.captures, { loc, action: "installs a handler that may abort" });}
  return { ...normalized, capabilities: inCapabilityOrder(normalized.capabilities) };
};

const requireSharedResult = (first: HandlerType | undefined, found: HandlerType, scene: { readonly aliases: CheckContext["aliases"]; readonly loc: Loc }): void => {
  if (first === undefined) {return;}
  if (!assignable(scene.aliases, found.result, first.result) || !assignable(scene.aliases, first.result, found.result)) {
    fail(scene.loc, `handlers of one with block must share a result type, found ${describe(found.result)} after ${describe(first.result)}`);
  }
};

export type { HandlerType };
export { handlerType, requireSharedResult };
