// Unused-mut: a name declared mut that nothing gives a new value (tooling.typ, lumo-lint), by an assignment, a mut argument
// Or a method that takes mut self. A mut parameter is left alone: its mark is a part of the fn's type.
import type { Binding, Expression } from "liblumoc/typed";
import type { Finding, Rule, RuleContext, Typed } from "#ide/rules/rule.ts";
import { declaredIn, nameRange, reading, within } from "#ide/rules/bindings.ts";

const changes = (expression: Readonly<Expression>): readonly Binding[] => {
  if (expression.kind === "assign") { return [expression.place.binding]; }
  return expression.kind === "call" ? expression.arguments.flatMap((argument) => (argument.place?.mode === "mut" ? [argument.place.binding] : [])) : [];
};
// The names an expression binds, those of a call's let arguments too.
const bound = (expression: Readonly<Expression>): readonly Binding[] => (expression.kind === "call" ? expression.arguments.flatMap((argument) => (argument.place?.mode === "let" ? [argument.place.binding] : [])) : declaredIn(expression));
// The compiler's own names, such as elements#, hold a character no written name does.
const kept = (binding: Readonly<Binding>, changed: Readonly<ReadonlySet<Binding>>): boolean => binding.mutable && binding.mode === undefined && !changed.has(binding) && !binding.name.endsWith("#");

const findingsIn = (context: Readonly<RuleContext>, typed: Readonly<Typed>): readonly Finding[] => typed.module.functions.flatMap((fn) => {
  const changed = new Set(reading(fn.body).flatMap((expression) => changes(expression)));
  return within(fn.body).flatMap((expression) => bound(expression)).filter((binding) => kept(binding, changed)).flatMap((binding) => {
    const place = typed.text.place(binding.loc);
    const range = place?.file === context.path ? nameRange(context.syntax, place.range.start, binding.name) : undefined;
    return range === undefined ? [] : [{ range, message: `${binding.name} keeps its value; remove its mut` }];
  });
});

const unusedMut: Rule = { name: "unused-mut", kind: "typed", check: (context) => (context.typed === undefined ? [] : findingsIn(context, context.typed)) };

export { unusedMut };
