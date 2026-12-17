// Runs the lint rules on one file (tooling.typ, lumo-lint). Typed rules run only when the file's module checked.
import type { Finding, Rule, Typed } from "#lint/rules/rule.ts";
import type { Diagnostic } from "#lint/diagnostic.ts";
import type { Syntax } from "#lint/syntax.ts";
import { letAndReturn } from "#lint/rules/let-and-return.ts";
import { naming } from "#lint/rules/naming.ts";
import { unusedBinding } from "#lint/rules/unused-binding.ts";

const rules: readonly Rule[] = [naming, letAndReturn, unusedBinding];

const diagnosticOf = (path: string, rule: Readonly<Rule>, finding: Readonly<Finding>): Diagnostic => ({ path, range: finding.range, message: finding.message, severity: "warning", source: "lumo-lint", code: rule.name });

const lintFile = (path: string, syntax: Readonly<Syntax>, typed: Readonly<Typed> | undefined): readonly Diagnostic[] => rules
  .filter((rule) => rule.kind === "syntax" || typed !== undefined)
  .flatMap((rule) => rule.check({ path, syntax, typed }).map((finding) => diagnosticOf(path, rule, finding)))
  .toSorted((left, right) => left.range.start - right.range.start);

export { lintFile, rules };
