import type { Binding, ElaboratedFunction, ElaboratedModule, Expression, Statement } from "#src/lumo/typing/elaborated.ts";
import { CaptureAnalysis, containsBox } from "#src/lumo/lowering/captures.ts";
import type { Comput, Program, Type, TypeDeclaration, Value } from "#src/syntax.ts";
import type { EnumDefinition, VariantDefinition } from "#src/lumo/typing/types.ts";
import { fail, unreachable } from "#src/diagnostic.ts";
import { lowerType } from "#src/lumo/lowering/signatures.ts";
import { variantTag } from "#src/lumo/lowering/tags.ts";

type FunctionSource = Pick<ElaboratedFunction, "signature" | "parameters" | "body" | "loc">;
interface CaptureScope {
  readonly captures: Readonly<ReadonlyMap<Binding, readonly string[]>>;
  readonly typeNames: readonly string[];
}
const distinct = (items: readonly string[]): readonly string[] => [...new Set(items)];
const freshName = (name: string, used: Readonly<Set<string>>): string => {
  const candidate = used.has(name) ? freshName(`${name}$`, used) : name;
  used.add(candidate);
  return candidate;
};
const variantType = (definition: EnumDefinition, variant: VariantDefinition, moduleName: string): Type => {
  const tag: Type = { kind: "tag", loc: variant.loc, value: variantTag(moduleName, definition.name, variant.name) };
  return variant.fields.length === 0 ? tag : { kind: "tuple", loc: variant.loc, items: [tag, ...variant.fields.map((field) => lowerType(field.type, field.loc))] };
};
const enumDeclaration = (definition: EnumDefinition, moduleName: string): TypeDeclaration => {
  const items = definition.variants.map((variant) => variantType(definition, variant, moduleName));
  return { kind: "typeDeclaration", loc: definition.loc, name: definition.name, parameters: definition.typeParameters, body: items.length === 1 ? items[0] : { kind: "union", loc: definition.loc, items } };
};

const BodyLowering = class {
  private readonly module: ElaboratedModule;
  private readonly moduleName: string;
  private readonly analysis: Readonly<InstanceType<typeof CaptureAnalysis>>;
  private readonly names = new Map<Binding, string>();
  private readonly used: Set<string>;
  public constructor(module: ElaboratedModule, moduleName: string, analysis: Readonly<InstanceType<typeof CaptureAnalysis>>) {
    this.module = module;
    this.moduleName = moduleName;
    this.analysis = analysis;
    this.used = new Set(module.functions.map((fn) => fn.binding.name));
  }
  private name(binding: Binding): string {
    if (binding.kind === "function") { return binding.name; }
    const existing = this.names.get(binding);
    if (existing !== undefined) { return existing; }
    const name = freshName(binding.name, this.used);
    this.names.set(binding, name);
    return name;
  }
  private captures(expression: Expression, scope: CaptureScope): readonly string[] {
    return distinct(this.analysis.expression(expression, new Map()).flatMap((binding) => scope.captures.get(binding) ?? []));
  }
  public function(source: FunctionSource, outer: CaptureScope): Extract<Comput, { readonly kind: "function" }> {
    if (source.signature.effects.length > 0) { return fail(source.loc, "effect lowering is not yet supported"); }
    const typeNames = [...outer.typeNames, ...source.signature.typeParameters.map((parameter) => parameter.name)];
    const scope = { captures: new Map(outer.captures), typeNames };
    const usedCaptures = new Set([...this.module.enums.map((definition) => definition.name), ...typeNames, ...[...outer.captures.values()].flat()]);
    const captured = source.parameters.filter((parameter) => containsBox(parameter.type)).map((parameter) => {
      const name = freshName("c", usedCaptures);
      scope.captures.set(parameter, [name]);
      return { name, kindAnnotation: "capture", loc: parameter.loc };
    });
    const parameters = source.parameters.map((parameter) => ({ loc: parameter.loc, name: this.name(parameter), type: lowerType(parameter.type, parameter.loc, scope.captures.get(parameter)) }));
    const result: Type = { kind: "return", loc: source.body.loc, value: lowerType(source.signature.result, source.body.loc, this.captures(source.body, scope)) };
    return { kind: "function", loc: source.loc, aborts: false, effects: [], typeParameters: [...source.signature.typeParameters, ...captured], parameters, result, body: this.computation(source.body, scope) };
  }
  private variant(expression: Extract<Expression, { readonly kind: "variant" }>, scope: CaptureScope): Value {
    const definition = this.module.enums.find((candidate) => candidate.variants.includes(expression.variant));
    if (definition === undefined) { return fail(expression.loc, "variant has no enum declaration"); }
    const tag: Value = { kind: "tag", loc: expression.loc, value: variantTag(this.moduleName, definition.name, expression.variant.name) };
    return expression.fields.length === 0 ? tag : { kind: "tuple", loc: expression.loc, items: [tag, ...expression.fields.map((field) => this.value(field.expression, scope))] };
  }
  private value(expression: Expression, scope: CaptureScope): Value {
    switch (expression.kind) {
      case "reference": { return { kind: "name", loc: expression.loc, name: this.name(expression.binding) }; }
      case "unit": { return { kind: "tuple", loc: expression.loc, items: [] }; }
      case "variant": { return this.variant(expression, scope); }
      case "closure": {
        if (expression.parameters.some((parameter) => containsBox(parameter.type)) || containsBox(expression.signature.result)) { return fail(expression.loc, "closures with box-containing parameters or results are not yet supported"); }
        return { kind: "thunk", loc: expression.loc, body: this.function(expression, scope) };
      }
      case "integer": case "call": case "block": case "add": case "match": { return fail(expression.loc, `${expression.kind} is not yet supported in a lowered value slot`); }
      default: { return unreachable(expression); }
    }
  }
  private statements(statements: readonly Statement[], block: Pick<Extract<Expression, { readonly kind: "block" }>, "result" | "loc">, scope: CaptureScope): Comput {
    const first = statements.at(0);
    const rest = statements.slice(1);
    if (first === undefined) { return block.result === undefined ? { kind: "return", loc: block.loc, value: { kind: "tuple", loc: block.loc, items: [] } } : this.computation(block.result, scope); }
    if (first.kind === "expressionStatement") { return { kind: "let", loc: first.loc, name: "_", value: this.computation(first.expression, scope), body: this.statements(rest, block, scope) }; }
    const value = this.computation(first.value, scope);
    const name = this.name(first.binding);
    const local = { ...scope, captures: new Map([...scope.captures, [first.binding, this.captures(first.value, scope)]]) };
    return { kind: "let", loc: first.loc, name, value, body: this.statements(rest, block, local) };
  }
  private computation(expression: Expression, scope: CaptureScope): Comput {
    if (expression.kind === "block") { return this.statements(expression.statements, expression, scope); }
    if (expression.kind === "call") {
      const signature = expression.callee.type;
      if (expression.callee.kind !== "reference" || expression.callee.binding.kind !== "function" || signature.kind !== "function") { return fail(expression.loc, "only global calls with value arguments are supported in this lowering step"); }
      const typeArguments = expression.typeArguments.map((type, index) => {
        const parameter = signature.typeParameters[index];
        const captures = distinct(expression.arguments.flatMap((argument, argumentIndex) => signature.parameters[argumentIndex] === parameter ? this.captures(argument.expression, scope) : []));
        return lowerType(type, expression.loc, captures);
      });
      return { kind: "call", loc: expression.loc, callee: { kind: "name", loc: expression.callee.loc, name: expression.callee.binding.name }, typeArguments, capabilityArguments: [], arguments: expression.arguments.map((argument) => this.value(argument.expression, scope)) };
    }
    return { kind: "return", loc: expression.loc, value: this.value(expression, scope) };
  }
};

export const lowerModule = (module: ElaboratedModule, moduleName: string): Program => {
  const analysis = new CaptureAnalysis(module.functions);
  return { declarations: [...module.enums.map((definition) => enumDeclaration(definition, moduleName)), ...module.functions.map((fn) => ({ ...new BodyLowering(module, moduleName, analysis).function(fn, { captures: new Map(), typeNames: [] }), kind: "functionDeclaration", name: fn.binding.name } satisfies Program["declarations"][number]))] };
};
