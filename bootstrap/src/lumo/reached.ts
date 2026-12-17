// What a linked program keeps (lumo.typ, 모듈): every declaration of the root's package, and those of other packages,
// Core's among them, that a kept declaration names. LMIR refers to a declaration by its name, which appears as a string
// Somewhere in the referring declaration.
import { ModuleError } from "#src/module-error.ts";
import type { Program } from "#src/syntax.ts";
import { stringsIn } from "#src/strings-in.ts";
import { uniqueTypeNames } from "#src/lowering/unique-names.ts";

type Declaration = Program["declarations"][number];

// What linking made: every declaration in order, those of other packages than the root's, and the name each global was
// Declared under.
interface Linked {
  readonly declarations: readonly Declaration[];
  readonly prunable: Readonly<ReadonlySet<Declaration>>;
  readonly sources: Readonly<ReadonlyMap<string, string>>;
  readonly root: string;
}

// The declarations a kept one names that are not kept yet, each kept as it is found.
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- kept grows as declarations are found
const named = (declaration: Readonly<Declaration>, byName: Readonly<ReadonlyMap<string, readonly Declaration[]>>, kept: Set<Declaration>): readonly Declaration[] => [...stringsIn(declaration)].flatMap((name) => {
  const fresh = (byName.get(name) ?? []).filter((each) => !kept.has(each));
  for (const each of fresh) { kept.add(each); }
  return fresh;
});

// The declarations a program keeps, in their order: each one not prunable, and each prunable one a kept one names.
const reached = ({ declarations, prunable }: Readonly<Linked>): readonly Declaration[] => {
  const kept = new Set(declarations.filter((declaration) => !prunable.has(declaration)));
  const byName = Map.groupBy(prunable, (declaration) => declaration.name);
  const pending = [...kept];
  for (let declaration = pending.pop(); declaration !== undefined; declaration = pending.pop()) { pending.push(...named(declaration, byName, kept)); }
  return declarations.filter((declaration) => kept.has(declaration));
};

/**
 * The program linking made: the declarations it keeps, caps first, each global with the name it was declared under.
 * @param {Linked} linked - What linking made.
 * @returns {Program} The program.
 */
const linkedProgram = (linked: Readonly<Linked>): Program => {
  const declarations = reached(linked);
  const seen = new Set<string>();
  for (const declaration of declarations) {
    if (seen.has(declaration.name)) { throw new ModuleError(linked.root, new Error(`internal error: linking defines ${declaration.name} twice`)); }
    seen.add(declaration.name);
  }
  const capabilities = declarations.filter((declaration) => declaration.kind === "capabilityDeclaration");
  const ordered = [...capabilities, ...declarations.filter((declaration) => declaration.kind !== "capabilityDeclaration")];
  const withSource = (declaration: Readonly<Declaration>): Declaration => {
    const source = linked.sources.get(declaration.name);
    return source === undefined ? declaration : { ...declaration, source };
  };
  return uniqueTypeNames({ declarations: ordered.map((declaration) => withSource(declaration)) });
};

export { linkedProgram };
