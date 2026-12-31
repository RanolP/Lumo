import type { ArgsHandler, Given } from "#runtime/args.ts";
import { fsRuntime, tell } from "#runtime/fs.ts";
import type { FsHandler } from "#runtime/fs.ts";
import type { ReporterHandler } from "#runtime/reporter.ts";
import { argsRuntime } from "#runtime/args.ts";
import { reporterRuntime } from "#runtime/reporter.ts";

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
// Compare returns the Ordering whose discriminant is the sign of left - right; orderings lists their values for -1, 0 and 1.
// Integers arrive as numbers or numeral strings and Strings as JavaScript strings; compared lists the keys of each kind.
export const integerRuntime = ({ compared, orderings }: { readonly compared: readonly (readonly [string, "integer" | "string"])[]; readonly orderings: readonly Ordering[] }): Readonly<Record<string, TrapHandler | CompareHandler | AllocHandler | AllocErrorHandler>> => {
  // A trap the runtime raises names its reason; one a Lumo program performs passes its capabilities instead.
  const Trap = { trap: (reason?: unknown): never => { throw new Error(`lumo: ${typeof reason === "string" ? reason : "trap"}`); } };
  // JavaScript's < orders UTF-16 code units, which puts U+E000..U+FFFF after astral scalars; Lumo orders by scalar value.
  // Equal prefixes span the same code units, so one index walks both, and the longer String is the one with more code units.
  const [less, equal, greater] = orderings;
  const integers: CompareHandler = { compare: (_capabilities: unknown, left: Comparable, right: Comparable): Ordering | undefined => {
    if (left < right) { return less; }
    return left > right ? greater : equal;
  } };
  const strings: CompareHandler = {
    compare: (_capabilities: unknown, left: Comparable, right: Comparable): Ordering | undefined => {
      const [first, second] = [String(left), String(right)];
      for (let index = 0; index < first.length && index < second.length;) {
        const [one, other] = [first.codePointAt(index) ?? 0, second.codePointAt(index) ?? 0];
        if (one !== other) { return orderings[Math.sign(one - other) + 1]; }
        index += String.fromCodePoint(one).length;
      }
      return orderings[Math.sign(first.length - second.length) + 1];
    },
  };
  const comparisons = Object.fromEntries(compared.map(([key, kind]) => [key, kind === "integer" ? integers : strings]));
  const unperformed = "lumo: the JavaScript target does not perform Alloc";
  const Alloc: AllocHandler = {
    allocate: (): never => { throw new Error(unperformed); }, resize: (): never => { throw new Error(unperformed); },
    remap: (): never => { throw new Error(unperformed); }, free: (): never => { throw new Error(unperformed); },
  };
  const AllocError: AllocErrorHandler = { out_of_memory: (): never => { throw new Error("lumo: out of memory"); } };
  return { ...comparisons, Alloc, AllocError, Trap };
};
