import type { Type, TypeDeclaration } from "#src/lipir/syntax.ts";
import { targetTypeName } from "#src/types/target-types.ts";

// JavaScript's types for core's caps (runtime/layout.ts): slices of a Region, a shared array of which each version reads its
// Own values. A Vec is the first `len` slots of one, and a Bytes the slots [start, start + len).

const region: Type = { kind: "builtin", name: "Region" };
const size: Type = { kind: "int", name: "usize" };
const slice = (name: string, fields: readonly (readonly [string, Type])[]): Type => ({
  kind: "record",
  items: [{ kind: "tag", value: `core#${name}.${name}` }, ...fields.map(([, type]) => type)],
  labels: [undefined, ...fields.map(([label]) => label)],
  hidden: [false, ...fields.map(() => true)],
});

/**
 * The types JavaScript gives core's caps, as LIPIR declares them.
 */
export const jsActuals: readonly TypeDeclaration[] = [
  { name: targetTypeName("Array", "Vec"), parameters: ["T"], body: slice("Vec", [["region", region], ["len", size]]) },
  { name: targetTypeName("ByteArray", "Bytes"), parameters: [], body: slice("Bytes", [["region", region], ["start", size], ["len", size]]) },
];
