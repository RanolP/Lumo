// A copy of an elaborated expression whose own bindings are new, so the copy and the original can both stand in one
// Function. Bindings from outside the expression keep their identity. Or-patterns and guards copy arms (typing/arms.ts).
import type { Argument, Binding, Expression, Pattern, Statement } from "#src/lumo/typing/elaborated.ts";

type Fielded = Extract<Expression, { readonly kind: "tuple" | "variant" }>;
type Operating = Extract<Expression, { readonly kind: "call" | "assign" | "abort" }>;
type Declaring = Extract<Expression, { readonly kind: "block" | "closure" | "match" }>;

const Copier = class {
  private readonly renamed = new Map<Binding, Binding>();
  public binding(binding: Binding): Binding { return this.renamed.get(binding) ?? binding; }
  // A binding an or-pattern's alternatives share is declared once, by the first alternative that reaches it.
  public pattern(pattern: Pattern): Pattern {
    if (pattern.kind === "binding") { return { ...pattern, binding: this.renamed.get(pattern.binding) ?? this.fresh(pattern.binding) }; }
    return pattern.kind === "wildcard" || pattern.kind === "integer" ? pattern : { ...pattern, fields: pattern.fields.map((field) => this.pattern(field)) };
  }
  public expression(expression: Expression): Expression {
    switch (expression.kind) {
      case "integer": case "float": case "string": case "unit": { return expression; }
      case "reference": { return { ...expression, binding: this.binding(expression.binding) }; }
      case "tuple": case "variant": { return this.fielded(expression); }
      case "call": case "assign": case "abort": { return this.operation(expression); }
      case "block": case "closure": case "match": { return this.declaring(expression); }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }
  private fresh(binding: Binding): Binding {
    const copy = { ...binding };
    this.renamed.set(binding, copy);
    return copy;
  }
  private fielded(expression: Fielded): Expression {
    const fields = expression.fields.map((field) => this.argument(field));
    return expression.kind === "tuple" ? { ...expression, fields } : { ...expression, fields };
  }
  // A let argument names a new binding, which the code after the call reads.
  private argument(argument: Argument): Argument {
    const expression = this.expression(argument.expression);
    if (argument.place === undefined) { return { ...argument, expression }; }
    const binding = argument.place.mode === "let" ? this.fresh(argument.place.binding) : this.binding(argument.place.binding);
    return { ...argument, expression, place: { ...argument.place, binding } };
  }
  private statement(statement: Statement): Statement {
    if (statement.kind === "expressionStatement") { return { ...statement, expression: this.expression(statement.expression) }; }
    const value = this.expression(statement.value);
    return { ...statement, value, binding: this.fresh(statement.binding) };
  }
  private operation(expression: Operating): Expression {
    switch (expression.kind) {
      case "call": { const callee = this.expression(expression.callee); return { ...expression, callee, arguments: expression.arguments.map((arg) => this.argument(arg)) }; }
      case "assign": { const value = this.expression(expression.value); return { ...expression, value, place: { ...expression.place, binding: this.binding(expression.place.binding) } }; }
      case "abort": { return { ...expression, value: this.expression(expression.value) }; }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }
  private declaring(expression: Declaring): Expression {
    switch (expression.kind) {
      case "block": { const statements = expression.statements.map((statement) => this.statement(statement)); return { ...expression, statements, result: expression.result === undefined ? undefined : this.expression(expression.result) }; }
      case "closure": { const parameters = expression.parameters.map((parameter) => this.fresh(parameter)); return { ...expression, parameters, body: this.expression(expression.body) }; }
      case "match": { const subject = this.expression(expression.subject); return { ...expression, subject, arms: expression.arms.map((arm) => { const patterns = arm.patterns.map((pattern) => this.pattern(pattern)); return { ...arm, patterns, guard: arm.guard === undefined ? undefined : this.expression(arm.guard), body: this.expression(arm.body) }; }) }; }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }
};

export { Copier };
