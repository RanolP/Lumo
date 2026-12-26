import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import type { IntegerType } from "#src/lumo/typing/types.ts";
import type { Module } from "#src/lumo/syntax.ts";
import type { Queries } from "#src/query.ts";
import { refuseContracts } from "#src/lumo/contracts.ts";

export interface IntegerOptions {
  readonly defaultInteger?: IntegerType;
}

// Integer options; the handler of linking's queries (tooling.typ, 질의와 효과), the process's memory by default; and a
// Callback that meets each module before it is lowered, as editor tools that read types do: with the module's key, which
// Names everything its elaboration reads, and its elaboration, done when first forced and shared with its lowering. A tool
// Keeps what it derives from the elaboration in a query under that key, so an unchanged module is never elaborated for it.
// Linking may run more than once (linkOverIntegers), so a module can be met again; the last one counts.
export interface LinkOptions extends IntegerOptions {
  readonly queries?: Queries;
  readonly observe?: (module: string, key: string, elaborated: () => ElaboratedModule) => void;
  // What discharges a checked module's contracts, throwing for one it cannot; refuseContracts (contracts.ts) when unset.
  readonly prove?: (module: Module) => void;
}

// What checks each module's contracts once the whole program is type-checked.
export const proverOf = (options: LinkOptions): NonNullable<LinkOptions["prove"]> => options.prove ?? refuseContracts;
