// Unused-binding: a let binding, pattern binding or parameter that nothing reads (tooling.typ, lumo-lint). It reads the
// Elaborated module, where every name a body reads is a reference to the binding it resolved to.
import type { Binding, Contract, ElaboratedModule, Expression } from "lumo-bootstrap/src/lumo/typing/elaborated.ts";
import type { Finding, Rule, RuleContext, Typed } from "#ide/rules/rule.ts";
import { children, patternBindings, termsOf } from "lumo-bootstrap/src/lumo/typing/elaborated.ts";
import type { Syntax } from "#ide/syntax.ts";

// The bindings one expression declares and reads itself; those inside it are its children's.
interface Own { readonly declares: readonly Binding[]; readonly reads: readonly Binding[] }

const none: Own = { declares: [], reads: [] };

const blockDeclares = (expression: Readonly<Extract<Expression, { readonly kind: "block" }>>): readonly Binding[] => expression.statements.flatMap((statement) => (statement.kind === "let" ? [statement.binding] : []));

// A mut argument reads and writes its place.
const placesRead = (expression: Readonly<Extract<Expression, { readonly kind: "call" }>>): readonly Binding[] => expression.arguments.flatMap((argument) => (argument.place === undefined ? [] : [argument.place.binding]));

const own = (expression: Readonly<Expression>): Own => {
  switch (expression.kind) {
    case "block": { return { ...none, declares: blockDeclares(expression) }; }
    case "match": { return { ...none, declares: expression.arms.flatMap((arm) => arm.patterns.flatMap((pattern) => patternBindings(pattern))) }; }
    case "closure": { return { ...none, declares: expression.parameters }; }
    case "call": { return { ...none, reads: placesRead(expression) }; }
    case "reference": { return { ...none, reads: [expression.binding] }; }
    case "tuple": case "variant": case "assign": case "abort": case "integer": case "float": case "string": case "unit": { return none; }
    default: { const exhaustive: never = expression; return exhaustive; }
  }
};

const clauseTerms = (contract: Readonly<Contract> | undefined): readonly Expression[] => (contract?.clauses ?? []).flatMap((clause) => termsOf(clause.condition));

// What a with's fns hold, their bodies and the terms of their ensures, which are not children of its block.
const held = (expression: Readonly<Expression>): readonly Expression[] => (expression.kind === "block" ? expression.chosen ?? [] : []).flatMap((resolution) => (resolution.impl.inline ?? []).flatMap((method) => [[method.body], clauseTerms(method.contract)].flat()));

// An expression and all those inside it, outermost first.
const within = (expression: Readonly<Expression>): readonly Expression[] => [expression, ...children(expression).flatMap((child) => within(child))];

// Those and, at any depth, the ones a with's fns hold, which may read a binding as well.
const reading = (expression: Readonly<Expression>): readonly Expression[] => [expression, ...[...children(expression), ...held(expression)].flatMap((child) => reading(child))];

// Whether the program wrote a binding: the checker names the ones it makes up with characters no identifier holds.
const written = (binding: Readonly<Binding>): boolean => /^[\p{XID_Start}$][\p{XID_Continue}$]*$/u.test(binding.name) && !binding.name.startsWith("_");

const unread = (module: Readonly<ElaboratedModule>): readonly Binding[] => {
  // A method that implements a cap's operation takes the parameters the operation declares, read or not.
  const methods = new Set(module.impls.flatMap((impl) => impl.methods.map((method) => method.binding)));
  const parameters = module.functions.flatMap((fn) => (methods.has(fn.binding) ? [] : fn.parameters.filter((parameter) => parameter.mode === undefined && parameter.name !== "self")));
  const expressions = module.functions.flatMap((fn) => within(fn.body)).map((expression) => own(expression));
  const readers = module.functions.flatMap((fn) => [fn.body, ...clauseTerms(fn.contract)]).flatMap((expression) => reading(expression));
  const read = new Set(readers.flatMap((expression) => own(expression).reads));
  return [...parameters, ...expressions.flatMap((found) => found.declares)].filter((binding) => !read.has(binding) && written(binding));
};

// The name token a binding declares: the first token of its name at or after where its binding starts, on that line.
const nameRange = (syntax: Readonly<Syntax>, start: number, name: string): Finding["range"] | undefined => {
  const lineEnd = syntax.lines.lineEnd(syntax.lines.position(start).line);
  return syntax.significant.find((located) => located.token.kind === "ident" && located.token.text === name && located.range.start >= start && located.range.start <= lineEnd)?.range;
};

const findingsIn = (context: Readonly<RuleContext>, typed: Readonly<Typed>): readonly Finding[] => unread(typed.module).flatMap((binding) => {
  const place = typed.text.place(binding.loc);
  const range = place?.path === context.path ? nameRange(context.syntax, place.range.start, binding.name) : undefined;
  return range === undefined ? [] : [{ range, message: `${binding.name} is never read; remove it or name it _${binding.name}` }];
});

const unusedBinding: Rule = { name: "unused-binding", kind: "typed", check: (context) => (context.typed === undefined ? [] : findingsIn(context, context.typed)) };

export { unusedBinding };
