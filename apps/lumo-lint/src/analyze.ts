// Everything lumo-lint reports for one file: its syntax errors, the compiler's errors in it and its lint findings. The type
// Check covers the file's whole package, so callers that analyze many files of one package check it once.
import type { Checked } from "#lint/check.ts";
import type { Diagnostic } from "#lint/diagnostic.ts";
import type { Syntax } from "#lint/syntax.ts";
import type { Typed } from "#lint/rules/rule.ts";
import { lintFile } from "#lint/lint.ts";

// The elaborated module a file is part of, with the module's joined text.
const typedFor = (checked: Readonly<Checked>, file: string): Typed | undefined => {
  const text = [...checked.texts.values()].find((module) => module.parts.some((part) => part.path === file));
  const module = text === undefined ? undefined : checked.elaborated.get(text.name);
  return text === undefined || module === undefined ? undefined : { module, text };
};

const syntaxDiagnostics = (path: string, syntax: Readonly<Syntax>): readonly Diagnostic[] => syntax.errors.map((error) => ({ path, range: error.range, severity: "error", message: error.message, source: "lumo" }));

/**
 * The diagnostics of one file. A file with syntax errors reports them and the syntax rules' findings only.
 * @param {string} path - The file's absolute path.
 * @param {Syntax} syntax - The file's tree.
 * @param {Checked | undefined} checked - The type check of the file's package, when there is one.
 * @returns {readonly Diagnostic[]} The file's diagnostics in text order.
 */
const analyzeSyntax = (path: string, syntax: Readonly<Syntax>, checked: Readonly<Checked> | undefined): readonly Diagnostic[] => {
  const parses = syntax.errors.length === 0;
  const typed = checked === undefined || !parses ? undefined : typedFor(checked, path);
  const compiler = parses ? checked?.diagnostics.filter((diagnostic) => diagnostic.path === path) ?? [] : [];
  return [...syntaxDiagnostics(path, syntax), ...compiler, ...lintFile(path, syntax, typed)].toSorted((left, right) => left.range.start - right.range.start);
};

export { analyzeSyntax };
