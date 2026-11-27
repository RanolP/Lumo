import type { BundleTypeEntry, CapabilityInstance, Type, TypeParameter } from "#src/syntax.ts";
import { element } from "#src/diagnostic.ts";
import { substitute } from "#src/types/substitute.ts";

export interface Alias {
  readonly parameters: readonly TypeParameter[];
  readonly effectParameters: readonly string[];
  readonly body: Type;
}

export interface Capability {
  readonly parameters: readonly TypeParameter[];
  readonly entries: readonly BundleTypeEntry[];
}

// The program's type aliases and capability declarations, by name.
export type Aliases = Readonly<ReadonlyMap<string, Alias>>;
export type Capabilities = Readonly<ReadonlyMap<string, Capability>>;

// A cap instance's operations: the declared operation types with the cap's type parameters replaced by the instance's type arguments.
export const instanceOperations = (capability: Capability, instance: CapabilityInstance): readonly BundleTypeEntry[] => {
  if (capability.parameters.length === 0) {return capability.entries;}
  const substitutions = new Map(capability.parameters.map((parameter, index) => [parameter.name, element(instance.args ?? [], index, instance.loc)]));
  return capability.entries.map((entry) => ({ ...entry, type: substitute(entry.type, substitutions) }));
};
