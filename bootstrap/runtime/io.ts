import type { ArgsHandler, Given } from "#runtime/args.ts";
import { fsRuntime, tell } from "#runtime/fs.ts";
import type { FsHandler } from "#runtime/fs.ts";
import type { ReporterHandler } from "#runtime/reporter.ts";
import { argsRuntime } from "#runtime/args.ts";
import { reporterRuntime } from "#runtime/reporter.ts";

type Arithmetic = (capabilities: () => readonly [TrapHandler], left: string | number | bigint, right: string | number | bigint) => number | bigint;
type IntegerHandler = Readonly<Partial<Record<"trapping_add" | "trapping_sub" | "trapping_mul" | "trapping_div" | "trapping_rem", Arithmetic>>>;
interface TrapHandler { readonly trap: (reason?: unknown) => never }
// JavaScript's garbage collector owns memory, so nothing on this target performs Alloc, nor runs out of memory
// For AllocError to report.
interface AllocHandler { readonly allocate: () => never; readonly resize: () => never; readonly remap: () => never; readonly free: () => never }
interface AllocErrorHandler { readonly out_of_memory: () => never }
type Ordering = string | number | boolean;
interface CompareHandler { readonly compare: (capabilities: unknown, left: string | number | bigint, right: string | number | bigint) => Ordering | undefined }
type Comparable = string | number | bigint;

// One file table for the process, as the OS keeps one, however often a program asks for its capabilities.
const files = fsRuntime();
// A trap ends the program with 101, as Rust's panic does, apart from the small codes programs return (ltir.typ, runtime).
const trapCode = 101;

export interface RuntimeIo {
  // Std.cli's Args, std.fs's Fs and std.test's TestReporter, by their LTIR names.
  _L3std3cli4Args: ArgsHandler;
  _L3std2fs2Fs: FsHandler;
  _L3std4test12TestReporter: ReporterHandler;
}

// Writes text of the runtime's own to standard output, after what the program wrote there.
export const say = (text: string): void => { files.say(text); };

// Writes what the program wrote to its files and has not flushed, as the runtime does when main returns or traps.
export const flushFiles = (): void => { files.flushAll(); };

// Ends a program that threw instead of returning, and gives its exit code. A trap the runtime raises is an Error whose message
// Starts with "lumo: ", and ends the test that ran as crashed; any other error is the compiler's, and is thrown on.
export const trapped = (error: unknown, report: { readonly crashed: () => void }): number => {
  const isTrap = error instanceof Error && error.message.startsWith("lumo: ");
  if (isTrap) { report.crashed(); }
  flushFiles();
  if (!isTrap) { throw error; }
  tell(error.message);
  return trapCode;
};

// Ends the program's files when main has returned or trapped, and gives its exit code: 1 in place of 0 when something it
// Wrote was lost.
export const endFiles = (code: number): number => files.end() && code === 0 ? 1 : code;

// The report lumo test's main writes through TestReporter, which the runtime ends when main returns or traps.
export const reporter = reporterRuntime(say);

// The caps the runtime gives main, for what the program was started with; with nothing given, it has no arguments.
export const io = (given?: Given): RuntimeIo => ({ _L3std3cli4Args: argsRuntime(given ?? { words: [], wide: false }), _L3std2fs2Fs: files, _L3std4test12TestReporter: reporter });

// This factory is embedded in emitted modules, so all of its runtime dependencies are arguments.
// Instances lists each trapping arithmetic key with its type's range and operator; integers arrive as numbers or numeral
// Strings, or bigints.
export const arithmeticRuntime = (instances: readonly (readonly [string, string, string, "+" | "-" | "*" | "/" | "%"])[]): Readonly<Record<string, IntegerHandler>> => {
  // A type whose range lies within Number.MAX_SAFE_INTEGER of zero represents its values as numbers.
  const exactNumberMaximum = 9_007_199_254_740_991n;
  const zero = 0n;
  // Each operator gives the value to check against the type's range and its result. BigInt's / and % round toward zero as
  // Lumo's do; % checks the quotient, so MIN % -1 traps as in Rust.
  return Object.fromEntries(instances.map(([key, minimum, maximum, operator]) => {
    const [operation, calculate, calculateNumber] = ({
      "+": ["trapping_add", (left: bigint, right: bigint): bigint => left + right, (left: number, right: number): number => left + right],
      "-": ["trapping_sub", (left: bigint, right: bigint): bigint => left - right, (left: number, right: number): number => left - right],
      "*": ["trapping_mul", (left: bigint, right: bigint): bigint => left * right, (left: number, right: number): number => left * right],
      "/": ["trapping_div", (left: bigint, right: bigint): bigint => left / right, (left: number, right: number): number => (left - left % right) / right],
      "%": ["trapping_rem", (left: bigint, right: bigint): bigint => left % right, (left: number, right: number): number => left % right],
    } as const)[operator];
    const [low, high] = [BigInt(minimum), BigInt(maximum)];
    const [lowNumber, highNumber] = [Number(low), Number(high)];
    const divides = operator === "/" || operator === "%";
    // Operands and results of a number type are exact, and a result past the range rounds to a number still past it, so
    // The range check stays exact. Adding zero turns a -0 result into 0.
    const applyNumber = (capabilities: () => readonly [TrapHandler], left: string | number | bigint, right: string | number | bigint): number => {
      const [narrowLeft, narrowRight] = [Number(left), Number(right)];
      if (divides && narrowRight === 0) { return capabilities()[0].trap("division by zero"); }
      const result = calculateNumber(narrowLeft, narrowRight) + 0;
      const checked = operator === "%" ? (narrowLeft - result) / narrowRight : result;
      if (checked < lowNumber || checked > highNumber) { return capabilities()[0].trap("integer overflow"); }
      return result;
    };
    const applyBigint = (capabilities: () => readonly [TrapHandler], left: string | number | bigint, right: string | number | bigint): bigint => {
      const [wideLeft, wideRight] = [BigInt(left), BigInt(right)];
      if (divides && wideRight === zero) { return capabilities()[0].trap("division by zero"); }
      const result = calculate(wideLeft, wideRight);
      const checked = operator === "%" ? wideLeft / wideRight : result;
      if (checked < low || checked > high) { return capabilities()[0].trap("integer overflow"); }
      return result;
    };
    return [key, { [operation]: low >= -exactNumberMaximum && high <= exactNumberMaximum ? applyNumber : applyBigint }];
  }));
};

// This factory is embedded in emitted modules, so all of its runtime dependencies are arguments.
// Compare returns the Ordering whose discriminant is the sign of left - right; orderings lists their values for -1, 0 and 1.
// Integers arrive as numbers or numeral strings and Strings as JavaScript strings; compared lists the keys of each kind.
export const integerRuntime = ({ compared, orderings }: { readonly compared: readonly (readonly [string, "integer" | "string"])[]; readonly orderings: readonly Ordering[] }): Readonly<Record<string, TrapHandler | CompareHandler | AllocHandler | AllocErrorHandler>> => {
  // A trap the runtime raises names its reason; one a Lumo program performs passes its capabilities instead.
  const Trap = { trap: (reason?: unknown): never => { throw new Error(`lumo: ${typeof reason === "string" ? reason : "trap"}`); } };
  // JavaScript's < orders UTF-16 code units, which puts U+E000..U+FFFF after astral scalars; Lumo orders by scalar value.
  // Equal prefixes span the same code units, so one index walks both, and the longer String is the one with more code units.
  const comparisons = Object.fromEntries(compared.map(([key, kind]) => [key, {
    compare: (_capabilities: unknown, left: Comparable, right: Comparable): Ordering | undefined => {
      if (kind === "integer") { return orderings[typeof left === "number" && typeof right === "number" ? Math.sign(left - right) + 1 : Number(BigInt(left) > BigInt(right)) - Number(BigInt(left) < BigInt(right)) + 1]; }
      const [first, second] = [String(left), String(right)];
      for (let index = 0; index < first.length && index < second.length;) {
        const [one, other] = [first.codePointAt(index) ?? 0, second.codePointAt(index) ?? 0];
        if (one !== other) { return orderings[Math.sign(one - other) + 1]; }
        index += String.fromCodePoint(one).length;
      }
      return orderings[Math.sign(first.length - second.length) + 1];
    },
  }]));
  const unperformed = "lumo: the JavaScript target does not perform Alloc";
  const Alloc: AllocHandler = {
    allocate: (): never => { throw new Error(unperformed); }, resize: (): never => { throw new Error(unperformed); },
    remap: (): never => { throw new Error(unperformed); }, free: (): never => { throw new Error(unperformed); },
  };
  const AllocError: AllocErrorHandler = { out_of_memory: (): never => { throw new Error("lumo: out of memory"); } };
  return { ...comparisons, Alloc, AllocError, Trap };
};
