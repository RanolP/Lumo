// A module's contracts, its fns' ensures and its structs' wheres (lumo.typ, 계약).
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Node } from "#src/lumo/syntax.ts";

interface Written { readonly loc: Loc; readonly written: unknown }

const isLocated = (value: unknown): value is Node => typeof value === "object" && value !== null && "loc" in value;

// The ensures and wheres within a value of the tree, in the order written, leaving out the fields of the names in left.
// Only a fn has ensures and only a struct a where, so the keys name them wherever they are.
const contractsIn = (value: unknown, left: Readonly<ReadonlySet<string>>): readonly Written[] => {
  if (typeof value !== "object" || value === null) { return []; }
  return Object.entries(value).flatMap(([key, item]: readonly [string, unknown]): readonly Written[] => {
    if (left.has(key)) { return []; }
    const first: unknown = Array.isArray(item) ? item.at(0) : item;
    return (key === "ensures" || key === "where") && isLocated(first) ? [{ loc: first.loc, written: item }] : contractsIn(item, left);
  });
};

export { contractsIn };
