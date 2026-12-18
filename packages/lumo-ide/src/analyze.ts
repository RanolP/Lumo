// Everything lumo-lint reports for one file, in two passes (tooling.typ, 메모리와 실행): the syntax pass needs only the
// File's tree, and the typed pass the type check of its package, which covers every file of it, so callers that analyze
// Many files of one package check it once.
import type { Checked } from "#ide/check.ts";
import type { Diagnostic } from "#ide/diagnostic.ts";
import type { Syntax } from "#ide/syntax.ts";
import { lintFile } from "#ide/lint.ts";

const byStart = (diagnostics: readonly Diagnostic[]): readonly Diagnostic[] => diagnostics.toSorted((left, right) => left.range.start - right.range.start);

// The syntax errors and the syntax rules' findings.
const syntaxPass = (path: string, syntax: Readonly<Syntax>): readonly Diagnostic[] => byStart([
  ...syntax.errors.map((error): Diagnostic => ({ path, range: error.range, severity: "error", message: error.message, source: "lumo" })),
  ...lintFile({ path, syntax, typed: undefined }, "syntax"),
]);

// The compiler's errors in the file and the typed rules' findings. A file with syntax errors has none: its syntax errors
// Say what is wrong.
const typedPass = (path: string, syntax: Readonly<Syntax>, checked: Readonly<Checked>): readonly Diagnostic[] => {
  if (syntax.errors.length > 0) { return []; }
  const compiler = checked.diagnostics.filter((diagnostic) => diagnostic.path === path);
  return byStart([...compiler, ...checked.typed.get(path) ?? []]);
};

// Both passes, in text order.
const analyzeSyntax = (path: string, syntax: Readonly<Syntax>, checked: Readonly<Checked>): readonly Diagnostic[] => byStart([...syntaxPass(path, syntax), ...typedPass(path, syntax, checked)]);

export { analyzeSyntax, syntaxPass, typedPass };
