import type { CapabilityDefinition, EnumDefinition, FunctionType, ImplDefinition, Mode, Resolution, Type, TypeInference, VariantDefinition } from "#src/lumo/typing/types.ts";
import { fail, modeOf, typeName } from "#src/lumo/typing/types.ts";
import type { Inline } from "#src/syntax.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { integerRange } from "#src/types/integers.ts";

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
  | { readonly kind: "integer"; readonly value: bigint }
  | { readonly kind: "binding"; readonly binding: Binding }
  | { readonly kind: "tuple"; readonly fields: readonly Pattern[] }
  | { readonly kind: "variant"; readonly variant: VariantDefinition; readonly fields: readonly Pattern[] });
// A match arm. An or-pattern makes it stand for more than one pattern, which bind the same bindings; a guard, when there
// Is one, must hold for the arm to be taken (lumo.typ, match).
export interface MatchArm { readonly loc: Loc; readonly patterns: readonly Pattern[]; readonly guard: Expression | undefined; readonly body: Expression; readonly slotMode: "computation" }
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
  // Once mut and let places are values, a with's block that changes names known before it returns them after its result;
  // `carried` holds their values from before it, which an abort leaves them with.
  | { readonly kind: "block"; readonly statements: readonly Statement[]; readonly result: Expression | undefined; readonly chosen?: readonly Resolution[]; readonly carried?: readonly Expression[] }
  | { readonly kind: "closure"; readonly signature: FunctionType; readonly parameters: readonly Binding[]; readonly body: Expression }
  // The requirements the enclosing function lacks, each met by an impl.
  | { readonly kind: "call"; readonly callee: Expression; readonly typeArguments: readonly Type[]; readonly arguments: readonly Argument[]; readonly instances: readonly Resolution[] }
  | { readonly kind: "variant"; readonly variant: VariantDefinition; readonly fields: readonly Argument[]; readonly fieldEvaluationOrder: readonly number[] }
  | { readonly kind: "assign"; readonly place: Place; readonly value: Expression }
  // `abort v` in a fn! fn of an impl that may abort, whose type is !. It performs raise of core's Abort cap at v's type,
  // Or in an impl written in a with, whose clause it is in, aborts directly.
  | { readonly kind: "abort"; readonly value: Expression; readonly capability: CapabilityDefinition; readonly direct: boolean }
  | { readonly kind: "match"; readonly subject: Expression; readonly arms: readonly MatchArm[] });
export interface ElaboratedFunction {
  readonly kind: "function";
  readonly binding: Binding;
  readonly signature: FunctionType;
  readonly parameters: readonly Binding[];
  readonly body: Expression;
  readonly bodySlotMode: "computation";
  // What the fn's inline attribute asks, which lowering hands LMIR.
  readonly inline?: Inline;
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

// The two walks every reader of these trees needs, kept beside the types so a new kind is added to both at once.

// The expressions directly inside one, a closure's body among them, in the order they are written. A with's inline impls
// Are not among them.
export const children = (expression: Expression): readonly Expression[] => {
  switch (expression.kind) {
    case "closure": { return [expression.body]; }
    case "assign": case "abort": { return [expression.value]; }
    case "call": { return [expression.callee, ...expression.arguments.map((argument) => argument.expression)]; }
    case "tuple": case "variant": { return expression.fields.map((field) => field.expression); }
    case "block": { return [...expression.statements.map((statement) => statement.kind === "let" ? statement.value : statement.expression), ...expression.result === undefined ? [] : [expression.result]]; }
    case "match": { return [expression.subject, ...expression.arms.flatMap((arm) => arm.guard === undefined ? [arm.body] : [arm.guard, arm.body])]; }
    case "integer": case "string": case "unit": case "reference": { return []; }
    default: { const exhaustive: never = expression; return exhaustive; }
  }
};

// The names a pattern binds.
export const patternBindings = (pattern: Pattern): readonly Binding[] => {
  switch (pattern.kind) {
    case "wildcard": case "integer": { return []; }
    case "binding": { return [pattern.binding]; }
    case "tuple": case "variant": { return pattern.fields.flatMap(patternBindings); }
    default: { const exhaustive: never = pattern; return exhaustive; }
  }
};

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
      case "assign": { return { ...expression, place: { ...expression.place, binding: this.binding(expression.place.binding) }, value: this.expression(expression.value) }; }
      case "call": { return { ...expression, callee: this.expression(expression.callee), arguments: expression.arguments.map((arg) => this.argument(arg)), typeArguments: expression.typeArguments.map((type) => this.inference.resolve(type)) }; }
      case "tuple": case "variant": { return { ...expression, fields: expression.fields.map((arg) => this.argument(arg)) }; }
      case "block": { return { ...expression, statements: expression.statements.map((statement) => statement.kind === "let" ? { ...statement, binding: this.binding(statement.binding), value: this.expression(statement.value) } : { ...statement, expression: this.expression(statement.expression) }), result: expression.result === undefined ? undefined : this.expression(expression.result), ...expression.chosen === undefined ? {} : { chosen: expression.chosen.map((resolution) => this.inlineResolution(resolution)) } }; }
      case "closure": case "abort": { return expression.kind === "abort" ? { ...expression, value: this.expression(expression.value) } : { ...expression, parameters: expression.parameters.map((parameter) => this.binding(parameter)), body: this.expression(expression.body) }; }
      case "match": { return { ...expression, subject: this.expression(expression.subject), arms: expression.arms.map((arm) => ({ ...arm, patterns: arm.patterns.map((pattern) => this.finishPattern(pattern)), guard: arm.guard === undefined ? undefined : this.expression(arm.guard), body: this.expression(arm.body) })) }; }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }

  // An impl written in a with keeps its fns in its resolution, whose types inference completes with the function's.
  private inlineResolution(resolution: Resolution): Resolution {
    const { impl } = resolution;
    if (impl.inline === undefined) { return resolution; }
    const resolve = (type: Type): Type => this.inference.resolve(type);
    const inline = impl.inline.map((method) => ({ ...method, parameters: method.parameters.map((parameter) => this.binding(parameter)), body: this.expression(method.body) }));
    return { ...resolution, impl: { ...impl, ...impl.abort === undefined ? {} : { abort: resolve(impl.abort) }, inline } };
  }
  private static fitting(pattern: Extract<Pattern, { readonly kind: "integer" }>, type: Type): Pattern {
    const range = type.kind === "integer" ? integerRange(type.name) : undefined;
    if (range !== undefined && (pattern.value < range[0] || pattern.value > range[1])) { fail(pattern.loc, `${pattern.value} does not fit ${typeName(type)}`); }
    return { ...pattern, type };
  }
  private finishPattern(pattern: Pattern): Pattern {
    const type = this.inference.resolve(pattern.type);
    switch (pattern.kind) {
      case "wildcard": { return { ...pattern, type }; }
      // Inference has fixed the type here, so the pattern's range is known.
      case "integer": { return TreeResolver.fitting(pattern, type); }
      case "binding": { return { ...pattern, type, binding: this.binding(pattern.binding) }; }
      case "tuple": case "variant": { return { ...pattern, type, fields: pattern.fields.map((field) => this.finishPattern(field)) }; }
      default: { const exhaustive: never = pattern; return exhaustive; }
    }
  }
};
