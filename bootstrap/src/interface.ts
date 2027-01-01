import type { Program } from "#src/syntax.ts";
import { entryName } from "#src/link.ts";
import { floatCaps } from "#src/types/floats.ts";
import { printHeader } from "#src/print.ts";

interface InterfaceEntry {
  readonly name: string;
  readonly section: "layout" | "signature";
  readonly text: string;
}

const sectionOf = (kind: Program["declarations"][number]["kind"]): InterfaceEntry["section"] => kind === "typeDeclaration" ? "layout" : "signature";

/**
 * The interface of an LTIR program: each declaration as an importer sees it, ordered by section and name.
 * A build tool hashes each entry on its own, so an importer rebuilds only when an entry it used changes.
 * A layout entry says how values of a type look; a signature entry says how to call a function or perform a cap.
 * Function bodies are not part of it, so an edit inside a body leaves every entry unchanged.
 * @param {Program} program The LTIR program.
 * @returns {readonly InterfaceEntry[]} The interface entries.
 */
const ltirInterface = (program: Program): readonly InterfaceEntry[] => program.declarations
  .map((declaration): InterfaceEntry => ({ name: declaration.name, section: sectionOf(declaration.kind), text: printHeader(declaration) }))
  .toSorted((left, right) => left.section.localeCompare(right.section) || left.name.localeCompare(right.name));

// The runtime implements these caps on every target; the build supplies any other cap main requires.
// Std.fs's Fs goes by its LTIR name, as every cap of a module other than the program does.
const fsCapability = "_L3std2fs2Fs";
// Std.cli's Args, the arguments the program was started with.
const argsCapability = "_L3std3cli4Args";
// Std.test's TestReporter, which the runtime gives only to a main lumo test runs.
const reporterCapability = "_L3std4test12TestReporter";
const runtimeProvided: ReadonlySet<string> = new Set([reporterCapability, "IntAdd", "IntSub", "IntMul", "IntDiv", "IntRem", "Compare", "IntCast", "Decimal", ...floatCaps, "Trap", "Alloc", "AllocError", "Text", "Array", "ByteArray", fsCapability, argsCapability]);

// The caps main requires that code outside the program implements: main's effects, less the caps the runtime provides.
// Main is the root module's, or main itself in LTIR written by hand.
const externCapabilities = (program: Program, root?: string): readonly string[] => {
  const main = program.declarations.find((declaration) => declaration.kind === "functionDeclaration" && declaration.name === entryName(root));
  const effects = main?.kind === "functionDeclaration" ? main.effects : [];
  return [...new Set(effects.map((effect) => effect.capability))].filter((name) => !runtimeProvided.has(name)).toSorted();
};

export { type InterfaceEntry, argsCapability, externCapabilities, fsCapability, reporterCapability, ltirInterface, runtimeProvided };
