// Naming: functions, parameters, locals, fields and variants are snake_case; types, structs, enums, caps, aliases and type
// Parameters are PascalCase (tooling.typ, lumo-lint).
import type { Finding, Rule, RuleContext } from "#ide/rules/rule.ts";
import type { Located } from "#ide/syntax.ts";
import { parentOf } from "#ide/syntax.ts";

type Case = "snake" | "pascal";

const patterns: Readonly<Record<Case, RegExp>> = { snake: /^_*[a-z][a-z0-9_]*$/u, pascal: /^_*[A-Z][A-Za-z0-9]*$/u };
const caseNames: Readonly<Record<Case, string>> = { snake: "snake_case", pascal: "PascalCase" };

// The case a declared name takes, by the node that declares it.
const casing: Readonly<Partial<Record<string, Case>>> = {
  fn_decl: "snake",
  method: "snake",
  operation: "snake",
  parameter: "snake",
  mut_pattern: "snake",
  let_argument: "snake",
  named_field: "snake",
  variant: "snake",
  enum_decl: "pascal",
  struct_decl: "pascal",
  cap_decl: "pascal",
  alias_decl: "pascal",
  type_parameter: "pascal",
  associated_type: "pascal",
};

// The let statement, its pattern and the pattern's path above a let's name.
const letDepth = 3;

// `let x = …`: the name of a let whose pattern is one name.
const isLetName = (located: Readonly<Located>): boolean => {
  if (located.ancestors.length < letDepth) { return false; }
  const [statement, pattern, path] = located.ancestors.slice(-letDepth);
  const names = path.children.flatMap((child) => (child.type === "token" && child.kind === "ident" ? [child] : []));
  const lone = path.kind === "path_pattern" && path.children.every((child) => child.type === "token") && names.length === 1;
  return lone && pattern.kind === "pattern" && statement.kind === "let_statement";
};

const expected = (located: Readonly<Located>): Case | undefined => {
  if (located.token.kind !== "ident") { return undefined; }
  if (located.token.field === "path") { return isLetName(located) ? "snake" : undefined; }
  return located.token.field === "name" ? casing[parentOf(located)?.kind ?? ""] : undefined;
};

const findingOf = (located: Readonly<Located>): readonly Finding[] => {
  const want = expected(located);
  const { text } = located.token;
  if (want === undefined || patterns[want].test(text)) { return []; }
  return [{ range: located.range, message: `${text} should be ${caseNames[want]}` }];
};

const naming: Rule = { name: "naming", kind: "syntax", check: (context: Readonly<RuleContext>) => context.syntax.significant.flatMap((located) => findingOf(located)) };

export { naming };
