import type { CProgram } from "#src/target/c-program.ts";
import type { CType } from "#src/target/c-types.ts";
import type { Count } from "#src/target/c-values.ts";
import { counting } from "#src/target/c-values.ts";

// How a C Region holds the values of a type T side by side: as C lays T out.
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

/**
 * How a Region holds values of a type.
 * @param {CProgram} program The program.
 * @param {CType} type The type, which has a C type.
 * @returns {Slots} The C of its slots.
 */
const slotsOf = (program: Readonly<CProgram>, type: CType): Slots => {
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

export { slotsOf };
export type { Slots };
