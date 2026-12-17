import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import type { IntegerType } from "#src/lumo/typing/types.ts";

export interface IntegerOptions {
  readonly defaultInteger?: IntegerType;
}

// Where linking keeps what it computed, by kind and key, so a later link, in this process or another, need not compute it
// Again (tooling.typ, 증분 검사). Keys are built from hashes this hashes; values are JSON.
export interface CompileCache {
  readonly hash: (text: string) => string;
  readonly get: (kind: string, key: string) => string | undefined;
  readonly set: (kind: string, key: string, value: string) => void;
}

// Integer options; a cache; and a callback that sees each module once it is elaborated, before it is lowered, as editor
// Tools that read types do, for the modules observes picks (all by default). Those are elaborated even when their
// Lowering is cached. Observes also gets the module's key in the cache, which names everything its elaboration reads, so a
// Tool can keep what it derives from the elaboration under that key and pass on the module next time. Linking may run
// More than once (linkOverIntegers), so a module can be seen again; the last one counts.
export interface LinkOptions extends IntegerOptions {
  readonly cache?: CompileCache;
  readonly observe?: (module: string, elaborated: ElaboratedModule) => void;
  readonly observes?: (module: string, key: string | undefined) => boolean;
}
