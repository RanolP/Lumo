// Runs the lint rules on one file (tooling.typ, lumo-lint). Typed rules run only when the file's module checked.
import type { Finding, Rule, RuleContext } from "#ide/rules/rule.ts";
import type { Diagnostic } from "#ide/diagnostic.ts";
import { letAndReturn } from "#ide/rules/let-and-return.ts";
import { naming } from "#ide/rules/naming.ts";
import { unusedBinding } from "#ide/rules/unused-binding.ts";
import { unusedMut } from "#ide/rules/unused-mut.ts";

const rules: readonly Rule[] = [naming, letAndReturn, unusedBinding, unusedMut];

const diagnosticOf = (path: string, rule: Readonly<Rule>, finding: Readonly<Finding>): Diagnostic => ({ path, range: finding.range, message: finding.message, severity: "warning", source: "lumo-lint", code: rule.name });

// The findings of the rules of one kind: syntax rules always run, typed rules when the context has the typed module.
const lintFile = (context: Readonly<RuleContext>, kind: Rule["kind"]): readonly Diagnostic[] => rules
  .filter((rule) => rule.kind === kind && (kind === "syntax" || context.typed !== undefined))
  .flatMap((rule) => rule.check(context).map((finding) => diagnosticOf(context.path, rule, finding)));

export { lintFile, rules };
