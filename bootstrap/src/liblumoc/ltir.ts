// A checked program in LTIR, which every target is emitted from, and what can be asked of it.
import { externCapabilities as capabilitiesOf, ltirInterface as interfaceOf } from "#src/interface.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { print as printed } from "#src/print.ts";

// Build alone makes one: its private member keeps any other value from passing for it, and outside the package only its
// Type can be named. So what takes one need not check it again.
class Ltir {
  declare private readonly checked: true;
  public readonly program: TypedProgram;
  // The Lumo module whose main the program starts at, when it was built from one.
  public readonly root: string | undefined;

  public constructor(program: TypedProgram, root: string | undefined) {
    this.program = program;
    this.root = root;
  }
}

/**
 * The program as LTIR text, which build reads back.
 * @param {Ltir} ltir - The program.
 * @returns {string} The text.
 */
const print = ({ program }: Ltir): string => printed(program);

/**
 * What the program declares for others to call.
 * @param {Ltir} ltir - The program.
 * @returns {object[]} Each declaration's entry.
 */
const ltirInterface = ({ program }: Ltir): ReturnType<typeof interfaceOf> => interfaceOf(program);

/**
 * The caps main requires that its platform does not give, by their LTIR names.
 * @param {Ltir} ltir - The program.
 * @returns {readonly string[]} The names.
 */
const externCapabilities = ({ program, root }: Ltir): readonly string[] => capabilitiesOf(program, root);

export { Ltir, externCapabilities, ltirInterface, print };
