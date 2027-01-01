import type { CapabilityDefinition, EnumDefinition, FunctionType, ImplDefinition, InlineMethod, Mode, Resolution, Type, VariantDefinition } from "#src/lumo/typing/types.ts";
import { checkInteger, floatLiteralTag, integerValue } from "#src/lumo/typing/literals.ts";
import { fail, modeOf, typeName } from "#src/lumo/typing/types.ts";
import type { Inline } from "#src/syntax.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";

export interface Binding {
  // A field is one a struct's where reads, and a result what `return` names in an ensures.
  readonly kind: "function" | "parameter" | "local" | "pattern" | "operation" | "field" | "result";
  // An operation's binding is named by the operation and carries its cap; calling it performs the operation.
  readonly capability?: CapabilityDefinition;
  readonly name: string;
  readonly type: Type;
  readonly loc: Loc;
  // Whether the name was declared mut, or is a let parameter: only such a name is given a new value, by an assignment, a mut
  // Argument or a method that takes mut self (lumo.typ, mut 이름).
  readonly mutable: boolean;
  // A mut or let parameter, whose last value leaves the function.
  readonly mode?: "mut" | "let";
  // Where the assignment is that last gave a mut or let name this value, which a proof's error points to.
  readonly changed?: Loc;
  // A value the compiler holds, which no source names: a proof's error says nothing about it.
  readonly internal?: true;
  // A name the compiler made up for a field: it stands for the field's value itself.
  readonly generated?: true;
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
  // A number literal, of a type inference may not have fixed yet; one of a float type is resolved to a float.
  | { readonly kind: "integer"; readonly text: string }
  // A float literal's value, as its LTIR tag spells it.
  | { readonly kind: "float"; readonly tag: string }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "unit" }
  // Threaded marks the values threading builds again for an assignment, which nothing is given.
  | { readonly kind: "tuple"; readonly fields: readonly Argument[]; readonly threaded?: true }
  | { readonly kind: "reference"; readonly binding: Binding }
  // A with's block holds the impls it chose, which the calls in it use.
  // Once mut and let places are values, a with's block that changes names known before it returns them after its result;
  // `carried` holds their values from before it, which an abort leaves them with.
  | { readonly kind: "block"; readonly statements: readonly Statement[]; readonly result: Expression | undefined; readonly chosen?: readonly Resolution[]; readonly carried?: readonly Expression[] }
  | { readonly kind: "closure"; readonly signature: FunctionType; readonly parameters: readonly Binding[]; readonly body: Expression }
  // The requirements the enclosing function lacks, each met by an impl.
  | { readonly kind: "call"; readonly callee: Expression; readonly typeArguments: readonly Type[]; readonly arguments: readonly Argument[]; readonly instances: readonly Resolution[] }
  | { readonly kind: "variant"; readonly variant: VariantDefinition; readonly fields: readonly Argument[]; readonly fieldEvaluationOrder: readonly number[]; readonly threaded?: true }
  | { readonly kind: "assign"; readonly place: Place; readonly value: Expression }
  // `abort v` in a fn! fn of an impl that may abort, whose type is !. It performs raise of core's Abort cap at v's type,
  // Or in an impl written in a with, whose clause it is in, aborts directly.
  | { readonly kind: "abort"; readonly value: Expression; readonly capability: CapabilityDefinition; readonly direct: boolean }
  | { readonly kind: "match"; readonly subject: Expression; readonly arms: readonly MatchArm[] });
// A typed condition (lumo.typ, 조건), which only contracts hold: no other pass reads one. Its terms are expressions typed
// As any other, with one difference in meaning: integer arithmetic and comparison a term performs by core's integer impls,
// Which its calls' instances name, are those of the unbounded integers, ubig and ibig, and neither overflow nor trap.
// A call's instances hold the impls it resolved with; a requirement missing there is met by the enclosing bound.
export type Condition = { readonly loc: Loc } & (
  // The Bool term is true.
  | { readonly kind: "holds"; readonly term: Expression }
  // Both are the same value, of one type.
  | { readonly kind: "same"; readonly left: Expression; readonly right: Expression }
  | { readonly kind: "both" | "either"; readonly left: Condition; readonly right: Condition }
  | { readonly kind: "negated"; readonly operand: Condition }
  | { readonly kind: "implies"; readonly premise: Condition; readonly conclusion: Condition });
export interface Clause { readonly name: string | undefined; readonly condition: Condition; readonly loc: Loc }
// A fn's ensures: the clauses, in order, over its parameters and the result, which `return` names.
export interface Contract { readonly parameters: readonly Binding[]; readonly result: Binding; readonly clauses: readonly Clause[] }
export interface OperationContract { readonly capability: CapabilityDefinition; readonly operation: string; readonly contract: Contract }
// A struct's where, over its fields.
export interface Invariant { readonly definition: EnumDefinition; readonly fields: readonly Binding[]; readonly condition: Condition }

export interface ElaboratedFunction {
  readonly kind: "function";
  readonly binding: Binding;
  readonly signature: FunctionType;
  readonly parameters: readonly Binding[];
  readonly body: Expression;
  readonly bodySlotMode: "computation";
  // What the fn's inline attribute asks, which lowering hands LMIR.
  readonly inline?: Inline;
  readonly contract?: Contract;
  // The names the body assigns, which threading records.
  readonly assigned?: readonly Binding[];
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
  // The ensures of the module's cap operations and the wheres of its structs; a fn's ensures are with the fn.
  readonly operationContracts: readonly OperationContract[];
  readonly invariants: readonly Invariant[];
  // The function bindings of imported modules, whose names are their LTIR names.
  readonly imported: readonly Binding[];
  // The module's top-level scope, which modules that import it resolve names in.
  readonly scope: Scope;
}

// The walks every reader of these trees needs, kept beside the types so a new kind is added to both at once.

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
    case "integer": case "float": case "string": case "unit": case "reference": { return []; }
    default: { const exhaustive: never = expression; return exhaustive; }
  }
};

// The terms of a condition, in the order they are written; they are not among any expression's children.
export const termsOf = (condition: Condition): readonly Expression[] => {
  switch (condition.kind) {
    case "holds": { return [condition.term]; }
    case "same": { return [condition.left, condition.right]; }
    case "both": case "either": { return [...termsOf(condition.left), ...termsOf(condition.right)]; }
    case "negated": { return termsOf(condition.operand); }
    case "implies": { return [...termsOf(condition.premise), ...termsOf(condition.conclusion)]; }
    default: { const exhaustive: never = condition; return exhaustive; }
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

// A literal's LTIR tag: an integer's is its value in decimal, a float's its shortest text and a string's its text.
export const literalTag = (literal: Extract<Expression, { readonly kind: "integer" | "float" | "string" }>): string => {
  if (literal.kind === "integer") { return integerValue(literal.text).toString(); }
  return literal.kind === "float" ? literal.tag : literal.value;
};

export const TreeResolver = class {
  private readonly inference: { readonly resolve: (type: Type) => Type };
  private readonly resolvedBindings = new Map<Binding, Binding>();
  // Set within a condition, whose terms no later pass of a program reads.
  private conditional = false;
  public constructor(inference: { readonly resolve: (type: Type) => Type }) { this.inference = inference; }
  public binding(binding: Binding): Binding {
    const existing = this.resolvedBindings.get(binding);
    if (existing !== undefined) { return existing; }
    const type = this.inference.resolve(binding.type);
    const resolved = type === binding.type ? binding : { ...binding, type };
    this.resolvedBindings.set(binding, resolved);
    return resolved;
  }

  public contract(contract: Contract): Contract {
    return { parameters: contract.parameters.map((parameter) => this.binding(parameter)), result: this.binding(contract.result), clauses: contract.clauses.map((clause) => this.clause(clause)) };
  }
  private clause(clause: Readonly<Clause>): Clause { return { name: clause.name, condition: this.condition(clause.condition), loc: clause.loc }; }
  // A condition's integer literals are checked here, by the check patterns take, at the literal.
  public condition(condition: Condition): Condition {
    const outer = this.conditional;
    this.conditional = true;
    const resolved = this.parts(condition);
    this.conditional = outer;
    return resolved;
  }
  private parts(condition: Condition): Condition {
    switch (condition.kind) {
      case "holds": { return { ...condition, term: this.expression(condition.term) }; }
      case "same": { return { ...condition, left: this.expression(condition.left), right: this.expression(condition.right) }; }
      case "both": case "either": { return { ...condition, left: this.condition(condition.left), right: this.condition(condition.right) }; }
      case "negated": { return { ...condition, operand: this.condition(condition.operand) }; }
      case "implies": { return { ...condition, premise: this.condition(condition.premise), conclusion: this.condition(condition.conclusion) }; }
      default: { const exhaustive: never = condition; return exhaustive; }
    }
  }

  public expression(expression: Expression): Expression {
    const type = this.inference.resolve(expression.type);
    if (expression.kind === "integer") { return this.number(expression, type); }
    return { ...this.contents(expression), type, mode: modeOf(type) };
  }
  private number(literal: Extract<Expression, { readonly kind: "integer" }>, type: Type): Expression {
    const { loc, mode, text } = literal;
    if (type.kind === "float") { return { kind: "float", loc, mode, type, tag: floatLiteralTag(text, type, loc) }; }
    if (this.conditional && type.kind === "integer") { checkInteger(integerValue(text), type, loc); }
    return { ...literal, type };
  }
  private argument(arg: Argument): Argument {
    const slotType = this.inference.resolve(arg.slotType);
    const place = arg.place === undefined ? {} : { place: { ...arg.place, binding: this.binding(arg.place.binding) } };
    return { expression: this.expression(arg.expression), slotType, slotMode: modeOf(slotType), ...place };
  }
  private contents(expression: Expression): Expression {
    switch (expression.kind) {
      case "integer": case "float": case "string": case "unit": case "reference": { return expression.kind === "reference" ? { ...expression, binding: this.binding(expression.binding) } : expression; }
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
    const contracted = inline.map((method: Readonly<InlineMethod>) => this.inlineContract(method));
    return { ...resolution, impl: { ...impl, ...impl.abort === undefined ? {} : { abort: resolve(impl.abort) }, inline: contracted } };
  }
  private inlineContract(method: InlineMethod): InlineMethod { return method.contract === undefined ? method : { ...method, contract: this.contract(method.contract) }; }
  private static fitting(pattern: Extract<Pattern, { readonly kind: "integer" }>, type: Type): Pattern {
    if (type.kind !== "integer") { return fail(pattern.loc, `integer pattern requires an integer, got ${typeName(type)}`); }
    checkInteger(pattern.value, type, pattern.loc);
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
