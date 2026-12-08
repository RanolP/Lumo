import type { Program } from "#src/syntax.ts";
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

export { type InterfaceEntry, ltirInterface };
