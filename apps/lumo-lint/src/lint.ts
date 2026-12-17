// Runs the lint rules on one file (tooling.typ, lumo-lint). Typed rules run only when the file's module checked.
import type { Finding, Rule, RuleContext } from "#lint/rules/rule.ts";
import type { Diagnostic } from "#lint/diagnostic.ts";
import { letAndReturn } from "#lint/rules/let-and-return.ts";
import { naming } from "#lint/rules/naming.ts";
import { unusedBinding } from "#lint/rules/unused-binding.ts";

const rules: readonly Rule[] = [naming, letAndReturn, unusedBinding];

const diagnosticOf = (path: string, rule: Readonly<Rule>, finding: Readonly<Finding>): Diagnostic => ({ path, range: finding.range, message: finding.message, severity: "warning", source: "lumo-lint", code: rule.name });

// The findings of the rules of one kind: syntax rules always run, typed rules when the context has the typed module.
const lintFile = (context: Readonly<RuleContext>, kind: Rule["kind"]): readonly Diagnostic[] => rules
  .filter((rule) => rule.kind === kind && (kind === "syntax" || context.typed !== undefined))
  .flatMap((rule) => rule.check(context).map((finding) => diagnosticOf(context.path, rule, finding)));

export { lintFile, rules };
