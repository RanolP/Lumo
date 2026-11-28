import type { Argument, Binding, ElaboratedFunction, ElaboratedModule, Expression, Statement } from "#src/lumo/typing/elaborated.ts";
import type { EnumDefinition, FunctionType, IntegerType, Type, VariantDefinition } from "#src/lumo/typing/types.ts";
import { Environment, bindParameters } from "#src/lumo/typing/environment.ts";
import type { FunctionHeader, Scope } from "#src/lumo/typing/environment.ts";
import type { Module, Expression as SourceExpression, Statement as SourceStatement } from "#src/lumo/syntax.ts";
import { PatternElaborator, missingPattern, namedFields } from "#src/lumo/typing/exhaustiveness.ts";
import { TypeInference, fail, integerType, modeOf, substitute, typeName } from "#src/lumo/typing/types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { TreeResolver } from "#src/lumo/typing/elaborated.ts";

interface ArgumentSlots { readonly types: readonly Type[]; readonly loc: Loc }
interface Context { readonly environment: Scope; readonly effects: readonly Type[] }
type Dotted = Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" | "recordConstruction" }>;
const callable = (type: Type, loc: Loc): FunctionType => {
  const unboxed = type.kind === "box" ? type.type : type;
  if (unboxed.kind !== "function") { return fail(loc, `cannot call ${typeName(unboxed)}`); }
  return unboxed;
};
const constructionValues = (source: Dotted, variant: VariantDefinition): readonly SourceExpression[] => {
  if (variant.style === "unitFields" && source.kind !== "dottedAccess") { return fail(source.loc, "a variant without fields is written without () or {}"); }
  switch (source.kind) {
    case "dottedAccess": { return variant.style === "unitFields" ? [] : fail(source.loc, "wrong field form for variant"); }
    case "dottedCall": { return variant.style === "positionalFields" ? source.arguments : fail(source.loc, "wrong field form for variant"); }
    case "recordConstruction": { return variant.style === "namedFields" ? namedFields(source.fields, variant, { loc: source.loc }).map((field) => field.value) : fail(source.loc, "wrong field form for variant"); }
    default: { const exhaustive: never = source; return exhaustive; }
  }
};
const variantFor = (source: Dotted, context: Context): { readonly definition: EnumDefinition; readonly variant: VariantDefinition } => {
  const definition = source.receiver.kind === "identifier" && context.environment.local(source.receiver.name) === undefined && context.environment.typeParameter(source.receiver.name) === undefined ? context.environment.enums.get(source.receiver.name) : undefined;
  if (definition === undefined) { return fail(source.loc, "type-associated functions are not yet specified"); }
  const variant = definition.variants.find((candidate) => candidate.name === source.member);
  if (variant === undefined) { return fail(source.loc, `unknown variant ${definition.name}.${source.member}; type-associated functions are not yet specified`); }
  return { definition, variant };
};
const Elaborator = class {
  private readonly defaultInteger: IntegerType;
  private readonly inference = new TypeInference();
  private readonly patterns = new PatternElaborator(this.inference);
  private readonly tree = new TreeResolver(this.inference);
  private readonly effectRequirements: { readonly required: readonly Type[]; readonly allowed: readonly Type[]; readonly loc: Loc }[] = [];
  public constructor(defaultInteger: IntegerType) { this.defaultInteger = defaultInteger; }
  public module(source: Module): ElaboratedModule {
    const environment = new Environment().module(source);
    const functions = environment.functions.map((header) => this.function(header));
    this.inference.complete(this.defaultInteger);
    for (const requirement of this.effectRequirements) { this.requireEffects(requirement.required, requirement.allowed, requirement.loc); }
    return { kind: "module", loc: source.loc, enums: environment.enums, functions: functions.map((fn) => this.finishFunction(fn)) };
  }
  private function(header: FunctionHeader): ElaboratedFunction {
    const parameters = bindParameters(header.source, header.signature, header.environment);
    const body = this.expression(header.source.body, { environment: header.environment, effects: header.signature.effects }, header.signature.result);
    return { kind: "function", binding: header.binding, signature: header.signature, parameters, body, bodySlotMode: "computation", loc: header.source.loc };
  }
  private finishFunction(fn: ElaboratedFunction): ElaboratedFunction {
    return { kind: "function", binding: this.tree.binding(fn.binding), signature: fn.signature, parameters: fn.parameters.map((parameter) => this.tree.binding(parameter)), body: this.tree.expression(fn.body), bodySlotMode: "computation", loc: fn.loc };
  }
  private node(loc: Loc, type: Type): Pick<Expression, "loc" | "type" | "mode"> { return { loc, type, mode: modeOf(this.inference.resolve(type)) }; }
  private expression(source: SourceExpression, context: Context, expected?: Type): Expression {
    const result = this.infer(source, context, expected === undefined ? undefined : this.inference.resolve(expected));
    if (expected !== undefined) { this.inference.compatible(expected, result.type, source.loc); }
    return result;
  }
  private infer(source: SourceExpression, context: Context, expected: Type | undefined): Expression {
    switch (source.kind) {
      case "block": { return this.block(source, context, expected); }
      case "closure": { return this.closure(source, context); }
      case "add": { return this.add(source, context, expected); }
      case "call": { return this.call(source, context, expected); }
      case "dottedAccess": case "dottedCall": case "recordConstruction": { return this.construction(source, context, expected); }
      case "match": { return this.match(source, context, expected); }
      case "real": case "string": case "integer": case "unit": case "identifier": { return this.leaf(source, context); }
      default: { const exhaustive: never = source; return exhaustive; }
    }
  }
  private leaf(source: Extract<SourceExpression, { readonly kind: "real" | "string" | "integer" | "unit" | "identifier" }>, context: Context): Expression {
    switch (source.kind) {
      case "real": case "string": { return fail(source.loc, `${source.kind === "real" ? "real numbers" : "strings"} are not yet supported in elaboration`); }
      case "integer": { return this.integer(source); }
      case "unit": { return { ...this.node(source.loc, { kind: "unit" }), kind: "unit" }; }
      case "identifier": { return this.reference(source, context); }
      default: { const exhaustive: never = source; return exhaustive; }
    }
  }
  private integer(source: Extract<SourceExpression, { readonly kind: "integer" | "real" }>): Expression {
    const type = source.suffix === "" ? this.inference.literal(source.loc) : integerType(source.suffix);
    if (type === undefined) { return fail(source.loc, "numeric suffix is not yet supported in elaboration"); }
    return { ...this.node(source.loc, type), kind: "integer", text: source.text };
  }
  private reference(source: Extract<SourceExpression, { readonly kind: "identifier" }>, context: Context): Expression {
    const binding = context.environment.local(source.name);
    if (binding === undefined) { return fail(source.loc, `unknown name ${source.name}`); }
    return { ...this.node(source.loc, binding.type), kind: "reference", binding };
  }
  private block(source: Extract<SourceExpression, { readonly kind: "block" }>, context: Context, expected: Type | undefined): Expression {
    const scope: Context = { environment: new Environment(context.environment), effects: context.effects };
    const statements = source.statements.map((statement) => this.statement(statement, scope));
    const result = source.result === undefined ? undefined : this.expression(source.result, scope, expected);
    return { ...this.node(source.loc, result?.type ?? { kind: "unit" }), kind: "block", statements, result };
  }
  private statement(source: SourceStatement, context: Context): Statement {
    if (source.kind === "expressionStatement") { return { kind: "expressionStatement", loc: source.loc, expression: this.expression(source.expression, context) }; }
    const annotation = source.type === undefined ? undefined : context.environment.resolveType(source.type, context.environment);
    const value = this.expression(source.value, context, annotation);
    const binding = { kind: "local", name: source.name, loc: source.loc, type: annotation ?? value.type } satisfies Binding;
    context.environment.bindLocal(binding);
    return { kind: "let", loc: source.loc, binding, value, slotMode: "computation" };
  }
  private closure(source: Extract<SourceExpression, { readonly kind: "closure" }>, context: Context): Expression {
    const environment = new Environment(context.environment);
    const signature = environment.resolveSignature(source, environment);
    const parameters = bindParameters(source, signature, environment);
    const body = this.expression(source.body, { environment, effects: signature.effects }, signature.result);
    return { ...this.node(source.loc, signature), kind: "closure", signature, parameters, body };
  }
  private add(source: Extract<SourceExpression, { readonly kind: "add" }>, context: Context, expected: Type | undefined): Expression {
    const slot = expected?.kind === "integer" ? expected : undefined;
    const left = this.expression(source.left, context, slot);
    const right = this.expression(source.right, context, left.type);
    const type = this.inference.resolve(left.type);
    this.inference.requireInteger(type, source.loc);
    return { ...this.node(source.loc, type), kind: "add", left, right };
  }
  private call(source: Extract<SourceExpression, { readonly kind: "call" }>, context: Context, expected: Type | undefined): Expression {
    const callee = this.expression(source.callee, context);
    const signature = callable(this.inference.resolve(callee.type), source.loc);
    const replacements = this.inference.instantiate(signature.typeParameters, source.loc);
    const instantiated = callable(substitute(signature, replacements), source.loc);
    if (expected !== undefined) { this.inference.compatible(expected, instantiated.result, source.loc); }
    const args = this.arguments(source.arguments, { types: instantiated.parameters, loc: source.loc }, context);
    this.effectRequirements.push({ required: instantiated.effects, allowed: context.effects, loc: source.loc });
    return { ...this.node(source.loc, this.inference.resolve(instantiated.result)), kind: "call", callee, arguments: args, typeArguments: signature.typeParameters.map((parameter) => replacements.get(parameter) ?? parameter) };
  }
  private requireEffects(required: readonly Type[], allowed: readonly Type[], loc: Loc): void {
    for (const effect of required) {
      if (!allowed.some((candidate) => this.inference.equal(effect, candidate))) { fail(loc, `call requires unnamed effect {${typeName(this.inference.resolve(effect))}} in enclosing function`); }
    }
  }
  private construction(source: Dotted, context: Context, expected: Type | undefined): Expression {
    const { definition, variant } = variantFor(source, context);
    const replacements = this.inference.instantiate(definition.typeParameters, source.loc);
    const type: Type = { kind: "enum", definition, arguments: definition.typeParameters.map((parameter) => replacements.get(parameter) ?? parameter) };
    if (expected !== undefined) { this.inference.unify(expected, type, source.loc); }
    const fields = variant.fields.map((field) => substitute(field.type, replacements));
    const values = constructionValues(source, variant);
    const args = this.arguments(values, { types: fields, loc: source.loc }, context);
    return { ...this.node(source.loc, this.inference.resolve(type)), kind: "variant", variant, fields: args, fieldEvaluationOrder: source.kind === "recordConstruction" ? source.fields.map((field) => variant.fields.findIndex((declared) => declared.name === field.name)) : args.map((_arg, index) => index) };
  }
  private match(source: Extract<SourceExpression, { readonly kind: "match" }>, context: Context, expected: Type | undefined): Expression {
    const subject = this.expression(source.subject, context);
    const arms: Extract<Expression, { readonly kind: "match" }>["arms"][number][] = [];
    for (const arm of source.arms) { arms.push(this.arm(arm, subject.type, { context, expected: expected ?? arms.at(0)?.body.type })); }
    this.exhaustive(arms, subject);
    const type = expected ?? arms.at(0)?.body.type;
    if (type === undefined) { return fail(source.loc, "result type of an empty match without a slot is not yet specified"); }
    return { ...this.node(source.loc, type), kind: "match", subject, arms };
  }
  private exhaustive(arms: Extract<Expression, { readonly kind: "match" }>["arms"], subject: Expression): void {
    const witness = missingPattern(arms.map((arm) => arm.pattern), this.inference.resolve(subject.type));
    if (witness !== undefined) { fail(subject.loc, `non-exhaustive match; missing case: ${witness}`); }
  }
  private arm(source: Extract<SourceExpression, { readonly kind: "match" }>["arms"][number], type: Type, options: { readonly context: Context; readonly expected: Type | undefined }): Extract<Expression, { readonly kind: "match" }>["arms"][number] {
    const scope = new Environment(options.context.environment);
    const pattern = this.patterns.pattern(source.pattern, type, scope);
    const body = this.expression(source.body, { environment: scope, effects: options.context.effects }, options.expected);
    return { loc: source.loc, pattern, body, slotMode: "computation" };
  }
  private arguments(sources: readonly SourceExpression[], slots: ArgumentSlots, context: Context): readonly Argument[] {
    if (sources.length !== slots.types.length) { return fail(slots.loc, `wrong arity: expected ${slots.types.length} arguments, got ${sources.length}`); }
    return sources.map((source, index) => {
      const expression = this.expression(source, context, slots.types[index]);
      const slotType = this.inference.resolve(slots.types[index]);
      return { expression, slotType, slotMode: modeOf(slotType) };
    });
  }
};
export const elaborate = (module: Module, options: { readonly defaultInteger: IntegerType }): ElaboratedModule => new Elaborator(options.defaultInteger).module(module);
