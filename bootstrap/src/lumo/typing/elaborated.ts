import type { CapabilityDefinition, EnumDefinition, FunctionType, ImplDefinition, Mode, Resolution, Type, TypeInference, VariantDefinition } from "#src/lumo/typing/types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { modeOf } from "#src/lumo/typing/types.ts";

export interface Binding {
  readonly kind: "function" | "parameter" | "local" | "pattern" | "operation";
  // An operation's binding is named by the operation and carries its cap; calling it performs the operation.
  readonly capability?: CapabilityDefinition;
  readonly name: string;
  readonly type: Type;
  readonly loc: Loc;
  // A mut or let parameter, which its function may assign.
  readonly mode?: "mut" | "let";
}
// `m.conn.0`: a local name and the field indices that lead into it.
export interface Place { readonly binding: Binding; readonly path: readonly number[] }
export interface Argument {
  readonly expression: Expression;
  readonly slotType: Type;
  readonly slotMode: Mode;
  // A mut argument reads its place as its expression; a let argument names a new binding and has a unit expression.
  readonly place?: Place & { readonly mode: "mut" | "let" };
}
export type Pattern = { readonly loc: Loc; readonly type: Type } & (
  | { readonly kind: "wildcard" }
  | { readonly kind: "binding"; readonly binding: Binding }
  | { readonly kind: "tuple"; readonly fields: readonly Pattern[] }
  | { readonly kind: "variant"; readonly variant: VariantDefinition; readonly fields: readonly Pattern[] });
export type Statement = { readonly loc: Loc } & (
  | { readonly kind: "let"; readonly binding: Binding; readonly value: Expression; readonly slotMode: "computation" }
  | { readonly kind: "expressionStatement"; readonly expression: Expression });
export type Expression = { readonly loc: Loc; readonly type: Type; readonly mode: Mode } & (
  | { readonly kind: "integer"; readonly text: string }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "unit" }
  | { readonly kind: "tuple"; readonly fields: readonly Argument[] }
  | { readonly kind: "reference"; readonly binding: Binding }
  // A with's block holds the impls it chose, which the calls in it use.
  | { readonly kind: "block"; readonly statements: readonly Statement[]; readonly result: Expression | undefined; readonly chosen?: readonly Resolution[] }
  | { readonly kind: "closure"; readonly signature: FunctionType; readonly parameters: readonly Binding[]; readonly body: Expression }
  // The requirements the enclosing function lacks, each met by an impl.
  | { readonly kind: "call"; readonly callee: Expression; readonly typeArguments: readonly Type[]; readonly arguments: readonly Argument[]; readonly instances: readonly Resolution[] }
  | { readonly kind: "variant"; readonly variant: VariantDefinition; readonly fields: readonly Argument[]; readonly fieldEvaluationOrder: readonly number[] }
  | { readonly kind: "add"; readonly operator: "+" | "-"; readonly left: Expression; readonly right: Expression }
  | { readonly kind: "assign"; readonly place: Place; readonly value: Expression }
  | { readonly kind: "match"; readonly subject: Expression; readonly arms: readonly { readonly loc: Loc; readonly pattern: Pattern; readonly body: Expression; readonly slotMode: "computation" }[] });
export interface ElaboratedFunction {
  readonly kind: "function";
  readonly binding: Binding;
  readonly signature: FunctionType;
  readonly parameters: readonly Binding[];
  readonly body: Expression;
  readonly bodySlotMode: "computation";
  readonly loc: Loc;
}
export interface ElaboratedModule {
  readonly kind: "module";
  readonly loc: Loc;
  readonly enums: readonly EnumDefinition[];
  readonly capabilities: readonly CapabilityDefinition[];
  readonly functions: readonly ElaboratedFunction[];
  // The module's impls; their methods are among its functions.
  readonly impls: readonly ImplDefinition[];
  // The function bindings of imported modules, whose names are their LTIR names.
  readonly imported: readonly Binding[];
  // The module's top-level scope, which modules that import it resolve names in.
  readonly scope: Scope;
}

export const TreeResolver = class {
  private readonly inference: Readonly<InstanceType<typeof TypeInference>>;
  private readonly resolvedBindings = new Map<Binding, Binding>();
  public constructor(inference: Readonly<InstanceType<typeof TypeInference>>) { this.inference = inference; }
  public binding(binding: Binding): Binding {
    const existing = this.resolvedBindings.get(binding);
    if (existing !== undefined) { return existing; }
    const resolved = { ...binding, type: this.inference.resolve(binding.type) };
    this.resolvedBindings.set(binding, resolved);
    return resolved;
  }

  public expression(expression: Expression): Expression {
    const type = this.inference.resolve(expression.type);
    return { ...this.contents(expression), type, mode: modeOf(type) };
  }
  private argument(arg: Argument): Argument {
    const slotType = this.inference.resolve(arg.slotType);
    const place = arg.place === undefined ? {} : { place: { ...arg.place, binding: this.binding(arg.place.binding) } };
    return { expression: this.expression(arg.expression), slotType, slotMode: modeOf(slotType), ...place };
  }
  private contents(expression: Expression): Expression {
    switch (expression.kind) {
      case "integer": case "string": case "unit": case "reference": { return expression.kind === "reference" ? { ...expression, binding: this.binding(expression.binding) } : expression; }
      case "add": case "assign": { return expression.kind === "add" ? { ...expression, left: this.expression(expression.left), right: this.expression(expression.right) } : { ...expression, place: { ...expression.place, binding: this.binding(expression.place.binding) }, value: this.expression(expression.value) }; }
      case "call": { return { ...expression, callee: this.expression(expression.callee), arguments: expression.arguments.map((arg) => this.argument(arg)), typeArguments: expression.typeArguments.map((type) => this.inference.resolve(type)) }; }
      case "tuple": case "variant": { return { ...expression, fields: expression.fields.map((arg) => this.argument(arg)) }; }
      case "block": { return { ...expression, statements: expression.statements.map((statement) => statement.kind === "let" ? { ...statement, binding: this.binding(statement.binding), value: this.expression(statement.value) } : { ...statement, expression: this.expression(statement.expression) }), result: expression.result === undefined ? undefined : this.expression(expression.result) }; }
      case "closure": { return { ...expression, parameters: expression.parameters.map((parameter) => this.binding(parameter)), body: this.expression(expression.body) }; }
      case "match": { return { ...expression, subject: this.expression(expression.subject), arms: expression.arms.map((arm) => ({ ...arm, pattern: this.finishPattern(arm.pattern), body: this.expression(arm.body) })) }; }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }

  private finishPattern(pattern: Pattern): Pattern {
    const type = this.inference.resolve(pattern.type);
    switch (pattern.kind) {
      case "wildcard": { return { ...pattern, type }; }
      case "binding": { return { ...pattern, type, binding: this.binding(pattern.binding) }; }
      case "tuple": case "variant": { return { ...pattern, type, fields: pattern.fields.map((field) => this.finishPattern(field)) }; }
      default: { const exhaustive: never = pattern; return exhaustive; }
    }
  }
};
