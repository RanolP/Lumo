// The names a module's expressions bind, and where their tokens are, which the rules on names read.
import type { Binding, Contract, Expression } from "liblumoc/typed";
import { children, patternBindings, termsOf } from "liblumoc/typed";
import type { Finding } from "#ide/rules/rule.ts";
import type { Syntax } from "#ide/syntax.ts";

// The names a block's lets or a match's patterns bind.
const declaredIn = (expression: Readonly<Expression>): readonly Binding[] => {
  if (expression.kind === "block") { return expression.statements.flatMap((statement) => (statement.kind === "let" ? [statement.binding] : [])); }
  return expression.kind === "match" ? expression.arms.flatMap((arm) => arm.patterns.flatMap((pattern) => patternBindings(pattern))) : [];
};

const clauseTerms = (contract: Readonly<Contract> | undefined): readonly Expression[] => (contract?.clauses ?? []).flatMap((clause) => termsOf(clause.condition));

// What a with's fns hold, their bodies and the terms of their ensures, which are not children of its block.
const held = (expression: Readonly<Expression>): readonly Expression[] => (expression.kind === "block" ? expression.chosen ?? [] : []).flatMap((resolution) => (resolution.impl.inline ?? []).flatMap((method) => [[method.body], clauseTerms(method.contract)].flat()));

// An expression and all those inside it, outermost first.
const within = (expression: Readonly<Expression>): readonly Expression[] => [expression, ...children(expression).flatMap((child) => within(child))];

// Those and, at any depth, the ones a with's fns hold, which may read a binding as well.
const reading = (expression: Readonly<Expression>): readonly Expression[] => [expression, ...[...children(expression), ...held(expression)].flatMap((child) => reading(child))];

// The name token a binding declares: the first token of its name at or after where its binding starts, on that line.
const nameRange = (syntax: Readonly<Syntax>, start: number, name: string): Finding["range"] | undefined => {
  const lineEnd = syntax.lines.lineEnd(syntax.lines.position(start).line);
  return syntax.significant.find((located) => located.token.kind === "ident" && located.token.text === name && located.range.start >= start && located.range.start <= lineEnd)?.range;
};

export { clauseTerms, declaredIn, nameRange, reading, within };
