import type { Type } from "#src/lumo/typing/types.ts";
import { integerRange } from "#src/types/integers.ts";

const rangeOf = (type: Type): readonly [bigint, bigint] | undefined => type.kind === "integer" ? integerRange(type.name) : undefined;

export { rangeOf };
