import type { BundleEntry, CapabilityInstance, Comput, EffectReference } from "#src/syntax.ts";
import { freeNames } from "#src/scope/traverse.ts";

type Pending = Readonly<ReadonlyMap<string, CapabilityInstance>>;

// A clause that names a variable of a handler its block has not installed yet reaches it as a named requirement, `{b: B}`, which the with fills once every handler of the block is installed.
const withRequirements = (entry: BundleEntry, pending: Pending): BundleEntry => {
  if (entry.value.kind !== "function") {return entry;}
  const { effects } = entry.value;
  const declared = new Set(effects.flatMap((effect) => effect.kind === "capability" && effect.name !== undefined ? [effect.name] : []));
  const added = freeNames(entry.value).capabilities.flatMap((name): EffectReference[] => {
    const instance = pending.get(name);
    return instance === undefined || declared.has(name) ? [] : [{ ...instance, kind: "capability", name }];
  });
  return added.length === 0 ? entry : { ...entry, value: { ...entry.value, effects: [...effects, ...added] } };
};

const siblingRequirements = (handler: Comput, pending: Pending): Comput => {
  if (handler.kind !== "handler") {return handler;}
  return { ...handler, capabilities: handler.capabilities.map((implementation) => ({ ...implementation, entries: implementation.entries.map((entry) => withRequirements(entry, pending)) })) };
};

export { siblingRequirements };
