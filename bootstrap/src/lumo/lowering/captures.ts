import type { Binding, ElaboratedFunction, Expression } from "#src/lumo/typing/elaborated.ts";
import type { EnumDefinition, Type } from "#src/lumo/typing/types.ts";
import { fail, unreachable } from "#src/diagnostic.ts";
import { substitute } from "#src/lumo/typing/types.ts";

type Dependencies = Readonly<ReadonlyMap<Binding, readonly Binding[]>>;
const merge = (items: readonly (readonly Binding[])[]): readonly Binding[] => [...new Set(items.flat())];
const references = (expression: Expression, bound: Readonly<Set<Binding>>): readonly Binding[] => {
  const closureReferences = (closure: Extract<Expression, { readonly kind: "closure" }>): readonly Binding[] => {
    for (const parameter of closure.parameters) { bound.add(parameter); }
    return references(closure.body, bound);
  };
  switch (expression.kind) {
    case "reference": { return [expression.binding]; }
    case "unit": case "integer": { return []; }
    case "closure": { return closureReferences(expression); }
    case "call": { return merge([references(expression.callee, bound), ...expression.arguments.map((argument) => references(argument.expression, bound))]); }
    case "variant": { return merge(expression.fields.map((field) => references(field.expression, bound))); }
    case "block": { return merge([...expression.statements.map((statement) => {
      if (statement.kind === "let") { bound.add(statement.binding); return references(statement.value, bound); }
      return references(statement.expression, bound);
    }), ...(expression.result === undefined ? [] : [references(expression.result, bound)])]); }
    case "add": case "match": { return fail(expression.loc, `${expression.kind} lowering is not yet supported`); }
    default: { return unreachable(expression); }
  }
};

export const CaptureAnalysis = class {
  private readonly functions: ReadonlyMap<Binding, ElaboratedFunction>;
  private readonly active = new Set<Binding>();
  public constructor(functions: readonly ElaboratedFunction[]) { this.functions = new Map(functions.map((fn) => [fn.binding, fn])); }
  public result(fn: ElaboratedFunction): readonly Binding[] {
    if (this.active.has(fn.binding)) { return fail(fn.loc, "recursive call capture inference is not yet supported"); }
    this.active.add(fn.binding);
    const result = this.expression(fn.body, new Map());
    this.active.delete(fn.binding);
    return result;
  }
  private block(expression: Extract<Expression, { readonly kind: "block" }>, scope: Dependencies): readonly Binding[] {
    const local = new Map(scope);
    for (const statement of expression.statements) {
      if (statement.kind === "let") { local.set(statement.binding, this.expression(statement.value, local)); }
    }
    return expression.result === undefined ? [] : this.expression(expression.result, local);
  }
  private call(expression: Extract<Expression, { readonly kind: "call" }>, scope: Dependencies): readonly Binding[] {
    const fn = expression.callee.kind === "reference" ? this.functions.get(expression.callee.binding) : undefined;
    if (fn === undefined) { return fail(expression.loc, "capture inference for indirect calls is not yet supported"); }
    const returned = new Set(this.result(fn));
    return merge(expression.arguments.flatMap((argument, index) => returned.has(fn.parameters[index]) ? [this.expression(argument.expression, scope)] : []));
  }
  public expression(expression: Expression, scope: Dependencies): readonly Binding[] {
    switch (expression.kind) {
      case "reference": { return scope.get(expression.binding) ?? (expression.binding.kind === "function" ? [] : [expression.binding]); }
      case "integer": case "unit": { return []; }
      case "block": { return this.block(expression, scope); }
      case "variant": { return merge(expression.fields.map((field) => this.expression(field.expression, scope))); }
      case "call": { return this.call(expression, scope); }
      case "closure": { const bound = new Set(expression.parameters); return merge(references(expression.body, bound).filter((binding) => !bound.has(binding) && binding.kind !== "function").map((binding) => scope.get(binding) ?? [binding])); }
      case "add": case "match": { return fail(expression.loc, `${expression.kind} lowering is not yet supported`); }
      default: { return unreachable(expression); }
    }
  }
};

export const containsBox = (type: Type, visited: Readonly<ReadonlySet<EnumDefinition>> = new Set()): boolean => {
  switch (type.kind) {
    case "box": { return true; }
    case "enum": {
      const replacements = new Map(type.definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
      const nested = new Set([...visited, type.definition]);
      return !visited.has(type.definition) && type.definition.variants.some((variant) => variant.fields.some((field) => {
        const fieldType = substitute(field.type, replacements);
        return containsBox(fieldType, nested);
      }));
    }
    case "function": case "integer": case "unit": case "parameter": { return false; }
    default: { return unreachable(type); }
  }
};
