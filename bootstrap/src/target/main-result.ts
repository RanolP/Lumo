import type { LipirFunction, Program } from "#src/lipir/syntax.ts";
import { declared, expand } from "#src/lipir/types.ts";
import { CompileError } from "#src/compile-error.ts";
import { entryName } from "#src/link.ts";
import { reporterCapability } from "#src/interface.ts";
import { typeText } from "#src/lipir/type-text.ts";

// What the host takes of a run: main's result as the exit code (lumo run), or the report of std.test's TestReporter, whose
// Counts decide the code (lumo test).
type Ending = "exit" | "test";
// How the host runs a program: how it ends, and the root module whose main it starts at, which LTIR written by hand has not.
interface Run { readonly ending: Ending; readonly root?: string | undefined }

/**
 * Whether main's result is the exit code (ltir.typ, runtime): an i32 is, and () and a main that never returns give 0.
 * lumo run builds only a main that does not require std.test's TestReporter, and lumo test only one that requires it and returns
 * (). Any other main fails the build, as does a program without main.
 * @param {Readonly<Program>} program The LIPIR program.
 * @param {{ ending: Ending, root?: string }} run How the host ends the run, and the root module whose main it runs.
 * @returns {boolean} Whether main returns the code.
 */
const mainOf = (program: Readonly<Program>, { ending, root }: Run): LipirFunction => {
  const code = program.exports.get(entryName(root));
  const main = program.functions.find(({ name }) => name === code);
  if (main === undefined) {throw new CompileError("the program does not declare fn main");}
  const reports = typeText(main.evidence.type).includes(reporterCapability);
  if (reports !== (ending === "test")) {throw new CompileError(ending === "test" ? "lumo test runs a main that requires std.test's TestReporter" : "a main that requires std.test's TestReporter runs only under lumo test");}
  return main;
};

const returnsCode = (program: Readonly<Program>, run: Run): boolean => {
  const { ending } = run;
  const main = mainOf(program, run);
  const result = expand(declared(program), main.result);
  if (ending === "exit" && result.kind === "int" && result.name === "i32") {return true;}
  if (result.kind === "never" || (result.kind === "record" && result.items.length === 0)) {return false;}
  throw new CompileError(`main returns ${typeText(main.result)}, but its result is the exit code: ${ending === "test" ? "()" : "() or i32"}`);
};

export { returnsCode };
export type { Ending, Run };
