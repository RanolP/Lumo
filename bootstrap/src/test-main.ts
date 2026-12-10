import type { Declaration, Type } from "#src/lumo/syntax.ts";
import { parse } from "#src/lumo/parse.ts";

// A name and its type arguments, `Raise[i32]`.
const applied = (base: string, items: readonly string[]): string => items.length === 0 ? base : `${base}[${items.join(", ")}]`;

// An effect as the source wrote it: `fs.Fs`, `Raise[i32]`.
const effectText = (type: Type): string => {
  if (type.kind === "nameType") { return applied(type.name, type.arguments.map((item) => effectText(item))); }
  if (type.kind === "projectionType") { return applied(`${effectText(type.base)}.${type.member}`, type.arguments.map((item) => effectText(item))); }
  if (type.kind === "unitType") { return "()"; }
  if (type.kind === "tupleType") { return `(${type.elements.map((element) => effectText(element)).join(", ")})`; }
  throw new Error(`lumo test cannot hand on the effect at ${type.loc.line}:${type.loc.column}`);
};

const isTest = (declaration: Declaration): declaration is Extract<Declaration, { readonly kind: "functionDeclaration" }> => declaration.kind === "functionDeclaration" && (declaration.attributes ?? []).some(({ path }) => path.join(".") === "test");

/**
 * The file with the main lumo test makes (lumo.typ, std.test): it runs each #[test] fn in order inside a with that fills
 * std.test's Test with reporting, and requires TestReporter and what the tests require besides Test.
 * @param {string} source A Lumo file that imports std.test and declares no main.
 * @returns {string} The file with its main.
 */
const withTestMain = (source: string): string => {
  const { declarations } = parse(source);
  if (declarations.some((declaration) => declaration.kind === "functionDeclaration" && declaration.name === "main")) { throw new Error("lumo test makes the file's main; the file cannot declare one"); }
  const tests = declarations.filter((declaration) => isTest(declaration));
  if (tests.length === 0) { throw new Error("the file declares no #[test] fn"); }
  const effects = new Set(tests.flatMap(({ effects: written }) => written.map((effect) => effectText(effect))).filter((effect) => effect !== "test.Test"));
  const runs = tests.map(({ name }) => `test.begin(${JSON.stringify(name)}); { with test.Test = test.reporting(); ${name}() }; test.end();`);
  return `${source}\nfn main{${["test.TestReporter", ...effects].join(", ")}}() = {\n  ${runs.join("\n  ")}\n}\n`;
};

export { withTestMain };
