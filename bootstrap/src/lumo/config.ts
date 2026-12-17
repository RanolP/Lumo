import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import type { IntegerType } from "#src/lumo/typing/types.ts";

export interface IntegerOptions {
  readonly defaultInteger?: IntegerType;
}

// Integer options, and a callback that sees each module once it is elaborated, before it is lowered, as editor tools that
// Read types do. Linking may run more than once (linkOverIntegers), so a module can be seen again; the last one counts.
export interface LinkOptions extends IntegerOptions { readonly observe?: (module: string, elaborated: ElaboratedModule) => void }
