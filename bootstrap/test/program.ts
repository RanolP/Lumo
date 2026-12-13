import { integerSet, withIntegerImpls } from "#src/lumo/integer-impls.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { check } from "#src/typing/program.ts";
import { elaborate } from "#src/lumo/typing/elaborate.ts";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { io } from "#runtime/io.ts";
import { parse } from "#src/parse.ts";
import { parse as parseLumo } from "#src/lumo/parse.ts";
import { readCore } from "#src/core-files.ts";

// What a test hands a program for its caps: cap name, then operation tag. Each operation receives the capability thunk first, as emitted code passes it.
type Capabilities = Readonly<Record<string, Readonly<Record<string, (capabilities: () => Capabilities, ...arguments_: readonly string[]) => unknown>>>>;

const checked = (source: string): void => {
  check(parse(source));
};

// Core's Owner and Alloc, which a program declares when it builds heap cells (ltir.typ 셀 할당).
const allocDeclarations = "\ncap Owner { `free`: fn (Block, usize) -> return () }\ncap Alloc { `allocate`: fn (usize, usize) -> return _L4core6Option[Block], `resize`: fn (Block, usize, usize) -> return _L4core4Bool, `remap`: fn (Block, usize, usize) -> return _L4core6Option[Block] }\ntype _L4core4Bool = `core#Bool.false` | `core#Bool.true`\ntype _L4core6Option[T] = `core#Option.none` | (`core#Option.some`, T)\n";

// Main's result a line each, as test/reported.ts gives a run's: an integer or a String is one line, a tuple its items in order.
const lines = (value: unknown): readonly string[] => {
  if (Array.isArray(value)) {return value.flatMap((item: unknown) => lines(item));}
  // A symbol here is an abort that escaped unchecked; dropping it would let the tuple's payload pass as the result.
  if (typeof value === "symbol") {throw new TypeError("main returned an unchecked abort");}
  return typeof value === "string" || typeof value === "number" || typeof value === "bigint" ? [String(value)] : [];
};

// Checks, emits and runs the program in-process; capabilities defaults to the CLI's runtime.
const run = async (source: string, capabilities: () => unknown = io): Promise<unknown> => {
  const program = check(parse(source));
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(emit(program))}`);
  if (module === undefined) {throw new Error("the emitted program does not export main");}
  return module.main(capabilities);
};

// Core's scope, the prelude a module elaborated on its own sees as it does when linked: its operators perform core's caps.
// Core's integer impls cover the integer types core names, the default integer and `integers`, as linking a program that
// Names them would give.
const corePrelude = async (integers: readonly string[] = []): Promise<Scope> => {
  const core = parseLumo(await readCore());
  const withImpls = withIntegerImpls(core, [...new Set([...integerSet("i32", [core]), ...integers])]);
  return elaborate(withImpls, { defaultInteger: { kind: "integer", name: "i32" }, naming: { module: "core", package: "core", global: (declared): string => declared } }).scope;
};

export { allocDeclarations, type Capabilities, checked, corePrelude, lines, run };
