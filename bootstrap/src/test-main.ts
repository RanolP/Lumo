import type { Declaration, Type } from "#src/lumo/syntax.ts";
import { CompileError } from "#src/compile-error.ts";
import type { Queries } from "#src/query.ts";
import { absoluteLocs } from "#src/lumo/anchors.ts";
import { parse } from "#src/lumo/parse.ts";

// A name and its type arguments, `Raise[i32]`.
const applied = (base: string, items: readonly string[]): string => items.length === 0 ? base : `${base}[${items.join(", ")}]`;

// An effect as the source wrote it: `fs.Fs`, `Raise[i32]`.
const effectText = (type: Type): string => {
  if (type.kind === "nameType") { return applied(type.name, type.arguments.map((item) => effectText(item))); }
  if (type.kind === "projectionType") { return applied(`${effectText(type.base)}.${type.member}`, type.arguments.map((item) => effectText(item))); }
  if (type.kind === "unitType") { return "()"; }
  if (type.kind === "tupleType") { return `(${type.elements.map((element) => effectText(element)).join(", ")})`; }
  throw new CompileError("lumo test cannot hand on this effect", type.loc);
};

const isTest = (declaration: Declaration): declaration is Extract<Declaration, { readonly kind: "functionDeclaration" }> => declaration.kind === "functionDeclaration" && (declaration.attributes ?? []).some(({ path }) => path.join(".") === "test");

/**
 * The main lumo test makes for a module (lumo.typ, std.test): it runs each #[test] fn in order inside a with that fills
 * std.test's Test with reporting, and requires TestReporter and what the tests require besides Test.
 * @param {string} source A module's Lumo source, which imports std.test and declares no main.
 * @param {Queries} queries What handles the compiler's queries.
 * @returns {string | undefined} The main's source, or undefined when the module declares no #[test] fn.
 */
const testMain = (source: string, queries?: Queries): string | undefined => {
  const { declarations } = absoluteLocs(parse(source, queries), source);
  const tests = declarations.filter((declaration) => isTest(declaration));
  if (tests.length === 0) { return undefined; }
  const declared = declarations.find((declaration) => declaration.kind === "functionDeclaration" && declaration.name === "main");
  if (declared !== undefined) { throw new CompileError("lumo test makes the module's main; a module with #[test] fns cannot declare one", declared.loc); }
  const effects = new Set(tests.flatMap(({ effects: written }) => written.map((effect) => effectText(effect))).filter((effect) => effect !== "test.Test"));
  const runs = tests.map(({ name }) => `test.begin(${JSON.stringify(name)}); { with test.Test = test.reporting(); ${name}() }; test.end();`);
  return `fn main{${["test.TestReporter", ...effects].join(", ")}}() = {\n  ${runs.join("\n  ")}\n}\n`;
};

export { testMain };
