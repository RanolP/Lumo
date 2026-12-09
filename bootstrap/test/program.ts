import { check } from "#src/typing/program.ts";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { io } from "#runtime/io.ts";
import { parse } from "#src/parse.ts";

// What a test hands a program for its caps: cap name, then operation tag. Each operation receives the capability thunk first, as emitted code passes it.
type Capabilities = Readonly<Record<string, Readonly<Record<string, (capabilities: () => Capabilities, ...arguments_: readonly string[]) => unknown>>>>;

const checked = (source: string): void => {
  check(parse(source));
};

// Core's Owner and Alloc, which a program declares when it builds heap cells (ltir.typ 셀 할당).
const allocDeclarations = "\ncap Owner { `free`: fn (Block, usize) -> return () }\ncap Alloc { `allocate`: fn (usize, usize) -> return _L4core6Option[Block], `resize`: fn (Block, usize, usize) -> return _L4core4Bool, `remap`: fn (Block, usize, usize) -> return _L4core6Option[Block] }\ntype _L4core4Bool = `core#Bool.false` | `core#Bool.true`\ntype _L4core6Option[T] = `core#Option.none` | (`core#Option.some`, T)\n";

// Checks, emits and runs the program in-process; capabilities defaults to the CLI's console and loop runtime.
const run = async (source: string, capabilities: () => unknown = io): Promise<unknown> => {
  const program = check(parse(source));
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(emit(program))}`);
  if (module === undefined) {throw new Error("the emitted program does not export main");}
  return module.main(capabilities);
};

export { allocDeclarations, type Capabilities, checked, run };
