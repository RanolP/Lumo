// Unused-binding: a let binding, pattern binding or parameter that nothing reads (tooling.typ, lumo-lint). It reads the
// Elaborated module, where every name a body reads is a reference to the binding it resolved to.
import type { Argument, Binding, ElaboratedModule, Expression, Pattern } from "lumo-bootstrap/src/lumo/typing/elaborated.ts";
import type { Finding, Rule, RuleContext, Typed } from "#lint/rules/rule.ts";
import type { Syntax } from "#lint/syntax.ts";

// What one expression holds: the expressions directly inside it, the bindings it declares and those it reads.
interface Parts { readonly inside: readonly Expression[]; readonly declares: readonly Binding[]; readonly reads: readonly Binding[] }

const patternBindings = (pattern: Readonly<Pattern>): readonly Binding[] => {
  if (pattern.kind === "binding") { return [pattern.binding]; }
  return pattern.kind === "wildcard" ? [] : pattern.fields.flatMap((field) => patternBindings(field));
};

const argumentsOf = (items: readonly Argument[]): readonly Expression[] => items.map((item) => item.expression);
const none: Parts = { inside: [], declares: [], reads: [] };

const blockParts = (expression: Readonly<Extract<Expression, { readonly kind: "block" }>>): Parts => ({
  inside: [...expression.statements.map((statement) => (statement.kind === "let" ? statement.value : statement.expression)), ...expression.result === undefined ? [] : [expression.result]],
  declares: expression.statements.flatMap((statement) => (statement.kind === "let" ? [statement.binding] : [])),
  reads: [],
});

const matchParts = (expression: Readonly<Extract<Expression, { readonly kind: "match" }>>): Parts => ({
  inside: [expression.subject, ...expression.arms.flatMap((arm) => [...arm.guard === undefined ? [] : [arm.guard], arm.body])],
  declares: expression.arms.flatMap((arm) => arm.patterns.flatMap((pattern) => patternBindings(pattern))),
  reads: [],
});

// A mut argument reads and writes its place.
const callParts = (expression: Readonly<Extract<Expression, { readonly kind: "call" }>>): Parts => ({
  inside: [expression.callee, ...argumentsOf(expression.arguments)],
  declares: [],
  reads: expression.arguments.flatMap((argument) => (argument.place === undefined ? [] : [argument.place.binding])),
});

const parts = (expression: Readonly<Expression>): Parts => {
  switch (expression.kind) {
    case "tuple": case "variant": { return { ...none, inside: argumentsOf(expression.fields) }; }
    case "call": { return callParts(expression); }
    case "block": { return blockParts(expression); }
    case "match": { return matchParts(expression); }
    case "closure": { return { ...none, inside: [expression.body], declares: expression.parameters }; }
    case "assign": case "abort": { return { ...none, inside: [expression.value] }; }
    case "reference": { return { ...none, reads: [expression.binding] }; }
    case "integer": case "string": case "unit": { return none; }
    default: { return none; }
  }
};

// The bindings an expression and those inside it declare, and those they read.
const walk = (expression: Readonly<Expression>): { readonly declared: readonly Binding[]; readonly read: readonly Binding[] } => {
  const { inside, declares, reads } = parts(expression);
  const nested = inside.map((part) => walk(part));
  return { declared: [...declares, ...nested.flatMap((found) => found.declared)], read: [...reads, ...nested.flatMap((found) => found.read)] };
};

// Whether the program wrote a binding: the checker names the ones it makes up with characters no identifier holds.
const written = (binding: Readonly<Binding>): boolean => /^[\p{XID_Start}$][\p{XID_Continue}$]*$/u.test(binding.name) && !binding.name.startsWith("_");

const unread = (module: Readonly<ElaboratedModule>): readonly Binding[] => {
  // A method that implements a cap's operation takes the parameters the operation declares, read or not.
  const methods = new Set(module.impls.flatMap((impl) => impl.methods.map((method) => method.binding)));
  const parameters = module.functions.flatMap((fn) => (methods.has(fn.binding) ? [] : fn.parameters.filter((parameter) => parameter.mode === undefined && parameter.name !== "self")));
  const bodies = module.functions.map((fn) => walk(fn.body));
  const read = new Set(bodies.flatMap((body) => body.read));
  return [...parameters, ...bodies.flatMap((body) => body.declared)].filter((binding) => !read.has(binding) && written(binding));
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
