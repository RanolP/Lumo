import type { Type } from "#src/lumo/typing/types.ts";
import { integerRange } from "#src/types/integers.ts";

// A pointer-sized integer is taken as 64 bits: a narrower target's values are among them.
const pointerSized: ReadonlyMap<string, string> = new Map([["usize", "u64"], ["isize", "i64"]]);

const rangeOf = (type: Type): readonly [bigint, bigint] | undefined => type.kind === "integer" ? integerRange(pointerSized.get(type.name) ?? type.name) : undefined;

export { rangeOf };
