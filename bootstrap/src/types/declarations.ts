import type { BundleTypeEntry, Type, TypeParameter } from "#src/syntax.ts";

export interface Alias {
  readonly parameters: readonly TypeParameter[];
  readonly effectParameters: readonly string[];
  readonly body: Type;
}

// The program's type aliases and capability declarations, by name.
export type Aliases = Readonly<ReadonlyMap<string, Alias>>;
export type Capabilities = Readonly<ReadonlyMap<string, readonly BundleTypeEntry[]>>;
