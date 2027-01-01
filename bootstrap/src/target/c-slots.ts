import type { CProgram } from "#src/target/c-program.ts";
import type { CType } from "#src/target/c-types.ts";
import type { Count } from "#src/target/c-values.ts";
import type { Numbered } from "#src/target/c-numbers.ts";
import { counting } from "#src/target/c-values.ts";
import { numbered } from "#src/target/c-numbers.ts";

// How a C Region holds the values of a type T side by side. A T of a few values takes as many bits as say which one it is:
// One, two or four, and none when T has one value. The rest lie as C lays T out.
// An address is that of the Region's first slot, and an index counts slots.
interface Slots {
  // The bytes `count` slots take.
  readonly size: (count: string) => string;
  // Whether `count` slots take more bytes than a size_t counts.
  readonly tooMany: (count: string) => string;
  // Writes the value of a slot to the address `to`, counting the references it holds once more.
  readonly load: (to: string, from: string, at: string) => string;
  // Moves the value at the address `from` into a slot, whose own is gone.
  readonly store: (to: string, at: string, from: string) => string;
  // Gives up the references a slot's value holds.
  readonly drop: (from: string, at: string) => string;
  // Copies the first `count` slots, counting the references they hold once more.
  readonly copyFirst: (to: string, from: string, count: string) => string;
}

// No bits: the value is the type's only one.
const empty = (type: CType, values: Numbered): Slots => ({
  size: () => "0",
  tooMany: () => "false",
  load: (to) => `{ ${type.native ?? ""} value = {0}; ${values.put("value", "0")} memcpy(${to}, &value, sizeof value); }`,
  store: () => "",
  drop: () => "",
  copyFirst: () => "",
});

// How many slots a byte holds, by the most values one tells apart: a whole number of them fill it, so that no slot crosses
// Two bytes and each is read and written at once.
const widths = [{ values: 2, bits: 1, each: 8 }, { values: 4, bits: 2, each: 4 }, { values: 16, bits: 4, each: 2 }] as const;
const packed = (type: CType, values: Numbered, { bits, each, values: told }: (typeof widths)[number]): Slots => {
  const [mask, native] = [told - 1, type.native ?? ""];
  const shift = `(at % ${each} * ${bits})`;
  const size = (count: string): string => `((${count}) / ${each} + ((${count}) % ${each} != 0))`;
  return {
    size,
    tooMany: () => "false",
    load: (to, from, index) => `{ size_t at = ${index}; unsigned number = ((unsigned)(${from})[at / ${each}] >> ${shift}) & ${mask}u; ${native} value = {0}; ${values.put("value", "number")} memcpy(${to}, &value, sizeof value); }`,
    // What the bits held before, a value given up or one a shrunk Region left, goes first.
    store: (to, index, from) => `{ size_t at = ${index}; ${native} value; memcpy(&value, ${from}, sizeof value); unsigned char *byte = (${to}) + at / ${each}; *byte = (unsigned char)((*byte & ~(${mask}u << ${shift})) | ((unsigned)${values.number("value")} << ${shift})); }`,
    drop: () => "",
    copyFirst: (to, from, count) => `memcpy(${to}, ${from}, ${size(count)});`,
  };
};

const laidOut = (program: Readonly<CProgram>, type: CType): Slots => {
  const [pointer, size] = [`${type.native ?? ""} *`, `sizeof(${type.native ?? ""})`];
  const counted = (items: string, at: string, count: Count): string => counting(program.types, type, [`((${pointer})(${items}))[${at}]`, count]);
  return {
    size: (count) => `((${count}) * ${size})`,
    tooMany: (count) => `(${count}) > (SIZE_MAX - sizeof(LumoRegion)) / ${size}`,
    load: (to, from, at) => `memcpy(${to}, (const ${pointer})(${from}) + (${at}), ${size}); ${counted(to, "0", "lumo_retain")}`,
    store: (to, at, from) => `memcpy((${pointer})(${to}) + (${at}), ${from}, ${size});`,
    drop: (from, at) => counted(from, at, "lumo_release"),
    copyFirst: (to, from, count): string => {
      const retained = counted(to, "item", "lumo_retain");
      return `memcpy(${to}, ${from}, (${count}) * ${size});${retained === "" ? "" : ` for (size_t item = 0; item < ${count}; item += 1) { ${retained}}`}`;
    },
  };
};

/**
 * How a Region holds values of a type.
 * @param {CProgram} program The program.
 * @param {CType} type The type, which has a C type.
 * @returns {Slots} The C of its slots.
 */
const slotsOf = (program: Readonly<CProgram>, type: CType): Slots => {
  const values = numbered(program, type);
  if (values?.count === 1) { return empty(type, values); }
  const width = values === undefined ? undefined : widths.find((each) => values.count <= each.values);
  return values === undefined || width === undefined ? laidOut(program, type) : packed(type, values, width);
};

export { slotsOf };
export type { Slots };
