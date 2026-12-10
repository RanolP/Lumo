import type { FsHandler } from "#runtime/fs.ts";
import { fsRuntime } from "#runtime/fs.ts";

type Arithmetic = (capabilities: () => { readonly Trap: TrapHandler }, left: string | number | bigint, right: string | number | bigint) => number | bigint;
type IntegerHandler = Readonly<Partial<Record<"trapping_add" | "trapping_sub" | "trapping_mul" | "trapping_div" | "trapping_rem", Arithmetic>>>;
interface TrapHandler { readonly trap: (reason?: unknown) => never }
interface TextHandler { readonly concat: (capabilities: unknown, left: string, right: string) => string }
// JavaScript's garbage collector owns memory, so nothing on this target performs Owner or Alloc, nor runs out of memory
// For AllocError to report; Text builds JavaScript strings.
interface OwnerHandler { readonly free: () => never }
interface AllocHandler { readonly allocate: () => never; readonly resize: () => never; readonly remap: () => never }
interface AllocErrorHandler { readonly out_of_memory: () => never }
interface CompareHandler { readonly compare: (capabilities: unknown, left: string | number | bigint, right: string | number | bigint) => string | undefined }
type Comparable = string | number | bigint;

// One file table for the process, as the OS keeps one, however often a program asks for its capabilities.
const files = fsRuntime();

export interface RuntimeIo {
  Console: {
    print: (capabilities: () => RuntimeIo, value: string) => [];
  };
  Loop: {
    next: (capabilities: () => RuntimeIo, value: string) => ["done"] | ["again", string];
  };
  // Std.fs's Fs, by its LTIR name.
  _L3std2fs2Fs: FsHandler;
}


export const io = (): RuntimeIo => ({
  Console: {
    print: (_capabilities: () => RuntimeIo, value: string): [] => {
      process.stdout.write(`${value}\n`);
      return [];
    },
  },
  Loop: {
    next: (_capabilities: () => RuntimeIo, value: string): ["done"] | ["again", string] => {
      const next = Number(value) - 1;
      return next === 0 ? ["done"] : ["again", String(next)];
    },
  },
  _L3std2fs2Fs: files,
});

// This factory is embedded in emitted modules, so all of its runtime dependencies are arguments.
// Compare returns the tag of Ordering whose discriminant is the sign of left - right; tags lists them for -1, 0 and 1.
// Integers arrive as numbers or numeral strings and Strings as JavaScript strings; compared lists the keys of each kind.
export const integerRuntime = (instances: readonly (readonly [string, string, string, "+" | "-" | "*" | "/" | "%"])[], { compared, tags, texts }: { readonly compared: readonly (readonly [string, "integer" | "string"])[]; readonly tags: readonly string[]; readonly texts: readonly string[] }): Readonly<Record<string, IntegerHandler | TrapHandler | CompareHandler | TextHandler | OwnerHandler | AllocHandler | AllocErrorHandler>> => {
  const maximumNumberInteger = 4_294_967_295n;
  // A trap the runtime raises names its reason; one a Lumo program performs passes its capabilities instead.
  const Trap = { trap: (reason?: unknown): never => { throw new Error(`lumo: ${typeof reason === "string" ? reason : "trap"}`); } };
  // Each operator gives the value to check against the type's range and its result. BigInt's / and % round toward zero as
  // Lumo's do; % checks the quotient, so MIN % -1 traps as in Rust.
  const additions = Object.fromEntries(instances.map(([key, minimum, maximum, operator]) => {
    const [operation, calculate] = ({
      "+": ["trapping_add", (left: bigint, right: bigint): readonly [bigint, bigint] => [left + right, left + right]],
      "-": ["trapping_sub", (left: bigint, right: bigint): readonly [bigint, bigint] => [left - right, left - right]],
      "*": ["trapping_mul", (left: bigint, right: bigint): readonly [bigint, bigint] => [left * right, left * right]],
      "/": ["trapping_div", (left: bigint, right: bigint): readonly [bigint, bigint] => [left / right, left / right]],
      "%": ["trapping_rem", (left: bigint, right: bigint): readonly [bigint, bigint] => [left / right, left % right]],
    } as const)[operator];
    const zero = 0n;
    const apply = (capabilities: () => { Trap: typeof Trap }, left: string | number | bigint, right: string | number | bigint): number | bigint => {
      if ((operator === "/" || operator === "%") && BigInt(right) === zero) { return capabilities().Trap.trap("division by zero"); }
      const [checked, result] = calculate(BigInt(left), BigInt(right));
      if (checked < BigInt(minimum) || checked > BigInt(maximum)) { return capabilities().Trap.trap("integer overflow"); }
      return BigInt(maximum) <= maximumNumberInteger ? Number(result) : result;
    };
    return [key, { [operation]: apply }];
  }));
  // JavaScript's < orders UTF-16 code units, which puts U+E000..U+FFFF after astral scalars; Lumo orders by scalar value.
  // Equal prefixes span the same code units, so one index walks both, and the longer String is the one with more code units.
  const comparisons = Object.fromEntries(compared.map(([key, kind]) => [key, {
    compare: (_capabilities: unknown, left: Comparable, right: Comparable): string | undefined => {
      if (kind === "integer") { return tags[Number(BigInt(left) > BigInt(right)) - Number(BigInt(left) < BigInt(right)) + 1]; }
      const [first, second] = [String(left), String(right)];
      for (let index = 0; index < first.length && index < second.length;) {
        const [one, other] = [first.codePointAt(index) ?? 0, second.codePointAt(index) ?? 0];
        if (one !== other) { return tags[Math.sign(one - other) + 1]; }
        index += String.fromCodePoint(one).length;
      }
      return tags[Math.sign(first.length - second.length) + 1];
    },
  }]));
  const unperformed = "lumo: the JavaScript target does not perform Owner or Alloc";
  const Owner: OwnerHandler = { free: (): never => { throw new Error(unperformed); } };
  const Alloc: AllocHandler = {
    allocate: (): never => { throw new Error(unperformed); }, resize: (): never => { throw new Error(unperformed); },
    remap: (): never => { throw new Error(unperformed); },
  };
  const AllocError: AllocErrorHandler = { out_of_memory: (): never => { throw new Error("lumo: out of memory"); } };
  const concatenations = Object.fromEntries(texts.map((key) => [key, { concat: (_capabilities: unknown, left: string, right: string): string => left + right }]));
  return { ...additions, ...comparisons, ...concatenations, Owner, Alloc, AllocError, Trap };
};
