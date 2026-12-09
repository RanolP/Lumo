import type { Argument, Binding, ElaboratedFunction, ElaboratedModule, Expression, Statement } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityDefinition, EnumDefinition, FunctionType, ImplDefinition, IntegerType, Resolution, Type, VariantDefinition } from "#src/lumo/typing/types.ts";
import type { ImportResolver, Naming, Scope } from "#src/lumo/typing/environment.ts";
import type { Module, Expression as SourceExpression, Statement as SourceStatement } from "#src/lumo/syntax.ts";
import { PatternElaborator, fieldAccess, isStruct, missingPattern, namedFields } from "#src/lumo/typing/exhaustiveness.ts";
import { TypeInference, fail, integerType, modeOf, substitute, typeName, valueTypeArgument } from "#src/lumo/typing/types.ts";
import type { Cases } from "#src/syntax.ts";
import { Environment } from "#src/lumo/typing/environment.ts";
import type { FunctionHeader } from "#src/lumo/typing/signature-syntax.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Requirement } from "#src/lumo/typing/resolve.ts";
import { TreeResolver } from "#src/lumo/typing/elaborated.ts";
import { bindParameters } from "#src/lumo/typing/signature-syntax.ts";
import { dispatch } from "#src/syntax.ts";
import { resolveRequirements } from "#src/lumo/typing/resolve.ts";
import { stringValue } from "#src/lumo/typing/string-literal.ts";

const comparisonFunctions = { "==": "eq", "!=": "ne", "<": "lt", "<=": "le", ">": "gt", ">=": "ge" } as const;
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
// The enum a construction names: `Color` in this module, or `util.Color` in an imported one.
const enumOf = (receiver: SourceExpression, environment: Scope): EnumDefinition | undefined => {
  if (receiver.kind === "identifier") { return environment.local(receiver.name) === undefined && environment.typeParameter(receiver.name) === undefined ? environment.enums.get(receiver.name) : undefined; }
  return receiver.kind === "dottedAccess" && receiver.receiver.kind === "identifier" ? environment.imported(receiver.receiver.name)?.enums.get(receiver.member) : undefined;
};
// `Color.red`, or a struct an imported module declares, `util.Point { … }`, which is `util.Point.Point { … }`.
const variantFor = (source: Dotted, context: Context): { readonly definition: EnumDefinition; readonly variant: VariantDefinition } => {
  const named = enumOf({ kind: "dottedAccess", receiver: source.receiver, member: source.member, loc: source.loc }, context.environment);
  const definition = enumOf(source.receiver, context.environment) ?? (isStruct(named) ? named : undefined);
  if (definition === undefined) { return fail(source.loc, "type-associated functions are not yet specified"); }
  const variant = definition.variants.find((candidate) => candidate.name === source.member);
  if (variant === undefined) { return fail(source.loc, `unknown variant ${definition.name}.${source.member}; type-associated functions are not yet specified`); }
  return { definition, variant };
};
// The cap an operation names: `Clock` in this module, or `util.Clock` in an imported one.
const capabilityOf = (receiver: SourceExpression, environment: Scope): CapabilityDefinition | undefined => {
  if (receiver.kind === "identifier") { return environment.local(receiver.name) === undefined && environment.typeParameter(receiver.name) === undefined ? environment.capabilities.get(receiver.name) : undefined; }
  return receiver.kind === "dottedAccess" && receiver.receiver.kind === "identifier" ? environment.imported(receiver.receiver.name)?.capabilities.get(receiver.member) : undefined;
};
// Every function of the modules a module imports, by the binding the module refers to it with, and the methods of the
// Impls it sees: those of core and of the modules it imports.
const importedFunctions = (root: Scope): readonly Binding[] => {
  const bindings = new Set<Binding>();
  const visible = new Set([...root.imports.values(), ...root.options.prelude === undefined ? [] : [root.options.prelude]]);
  for (const module of visible) { for (const binding of module.functions.values()) { bindings.add(binding); } }
  for (const module of visible) { for (const impl of module.impls.values()) { for (const method of impl.methods) { bindings.add(method.binding); } } }
  return [...bindings];
};
const Elaborator = class {
  private readonly defaultInteger: IntegerType;
  private readonly inference = new TypeInference();
  private readonly patterns = new PatternElaborator(this.inference);
  private readonly tree = new TreeResolver(this.inference);
  // Each call's requirements, checked once inference is complete; a requirement the enclosing function lacks is met by an
  // Impl, whose resolution the call's instances receive.
  private readonly effectRequirements: Requirement[] = [];
  private readonly options: { readonly naming?: Naming; readonly resolveImport?: ImportResolver; readonly prelude?: Scope };
  public constructor(defaultInteger: IntegerType, options: { readonly naming?: Naming; readonly resolveImport?: ImportResolver; readonly prelude?: Scope }) {
    this.defaultInteger = defaultInteger;
    this.options = options;
  }
  public module(source: Module): ElaboratedModule {
    const root = new Environment(undefined, this.options);
    const environment = root.module(source);
    const functions = environment.functions.map((header) => this.function(header));
    for (const [index, found] of resolveRequirements(this.effectRequirements, this.inference, this.defaultInteger).entries()) { this.effectRequirements[index].instances.push(...found); }
    const finished = functions.map((fn) => this.finishFunction(fn));
    const imported = importedFunctions(root).map((binding) => this.tree.binding(binding));
    const impls = [...root.impls.values()].map((impl) => this.finishImpl(impl));
    return { kind: "module", loc: source.loc, enums: environment.enums, capabilities: environment.capabilities, functions: finished, impls, imported, scope: root };
  }
  private finishImpl(impl: ImplDefinition): ImplDefinition {
    return { ...impl, methods: impl.methods.map((method) => ({ operation: method.operation, binding: this.tree.binding(method.binding) })) };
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
    const cases: Cases<SourceExpression, Expression> = {
      tuple: (node) => this.tuple(node, context, expected),
      position: (node) => this.position(node, context),
      block: (node) => this.block(node, context, expected),
      match: (node) => this.match(node, context, expected),
      closure: (node) => this.closure(node, context),
      add: (node) => this.add(node, context, expected),
      comparison: (node) => this.comparison(node, context, expected),
      call: (node) => this.call(node, context, expected),
      dottedAccess: (node) => this.member(node, context, expected),
      dottedCall: (node) => this.member(node, context, expected),
      recordConstruction: (node) => this.construction(node, context, expected),
      real: (node) => this.leaf(node, context),
      string: (node) => this.leaf(node, context),
      integer: (node) => this.leaf(node, context),
      unit: (node) => this.leaf(node, context),
      identifier: (node) => this.leaf(node, context),
    };
    return dispatch(source, cases);
  }

  private tuple(source: Extract<SourceExpression, { readonly kind: "tuple" }>, context: Context, expected: Type | undefined): Expression {
    const fields = source.elements.map((element, index): Argument => {
      const slot = expected?.kind === "tuple" ? expected.elements.at(index) : undefined;
      const expression = this.expression(element, context, slot);
      const slotType = valueTypeArgument(slot ?? expression.type, element.loc);
      return { expression, slotType, slotMode: modeOf(slotType) };
    });
    return { ...this.node(source.loc, { kind: "tuple", elements: fields.map((field) => field.slotType) }), kind: "tuple", fields };
  }
  private position(source: Extract<SourceExpression, { readonly kind: "position" }>, context: Context): Expression {
    return fieldAccess(this.expression(source.receiver, context), source.index, { loc: source.loc, inference: this.inference });
  }
  private leaf(source: Extract<SourceExpression, { readonly kind: "real" | "string" | "integer" | "unit" | "identifier" }>, context: Context): Expression {
    switch (source.kind) {
      case "real": { return fail(source.loc, "real numbers are not yet supported in elaboration"); }
      case "string": { return { ...this.node(source.loc, { kind: "primitive", name: "String" }), kind: "string", value: stringValue(source) }; }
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
    if (binding === undefined && context.environment.imported(source.name) !== undefined) { return fail(source.loc, `module ${source.name} is not a value; name one of its functions, such as ${source.name}.f`); }
    if (binding === undefined && isStruct(enumOf(source, context.environment))) { return this.construction({ kind: "dottedAccess", receiver: source, member: source.name, loc: source.loc }, context); }
    if (binding === undefined) { return fail(source.loc, `unknown name ${source.name}`); }
    return { ...this.node(source.loc, binding.type), kind: "reference", binding };
  }
  private block(source: Extract<SourceExpression, { readonly kind: "block" }>, context: Context, expected: Type | undefined): Expression {
    const scope: Context = { environment: new Environment(context.environment), effects: context.effects };
    const statements: Statement[] = [];
    for (const [index, statement] of source.statements.entries()) {
      if (statement.kind === "let" && statement.pattern.kind !== "variablePattern") {
        const result = this.patternLet(statement, { ...source, statements: source.statements.slice(index + 1) }, { context: scope, expected });
        return { ...this.node(source.loc, result.type), kind: "block", statements, result };
      }
      statements.push(this.statement(statement, scope));
    }
    const result = source.result === undefined ? undefined : this.expression(source.result, scope, expected);
    return { ...this.node(source.loc, result?.type ?? { kind: "unit" }), kind: "block", statements, result };
  }
  private patternLet(source: Extract<SourceStatement, { readonly kind: "let" }>, rest: Extract<SourceExpression, { readonly kind: "block" }>, options: { readonly context: Context; readonly expected: Type | undefined }): Expression {
    const { context, expected } = options;
    const annotation = source.type === undefined ? undefined : context.environment.resolveType(source.type, context.environment);
    const subject = this.expression(source.value, context, annotation);
    const environment = new Environment(context.environment);
    const pattern = this.patterns.irrefutable(source.pattern, annotation ?? subject.type, environment);
    const body = this.block(rest, { ...context, environment }, expected);
    return { ...this.node(source.loc, body.type), kind: "match", subject, arms: [{ loc: source.loc, pattern, body, slotMode: "computation" }] };
  }
  private statement(source: SourceStatement, context: Context): Statement {
    if (source.kind === "expressionStatement") { return { kind: "expressionStatement", loc: source.loc, expression: this.expression(source.expression, context) }; }
    const annotation = source.type === undefined ? undefined : context.environment.resolveType(source.type, context.environment);
    const value = this.expression(source.value, context, annotation);
    if (source.pattern.kind !== "variablePattern") { return fail(source.loc, "expected a variable let pattern"); }
    const binding = { kind: "local", name: source.pattern.name, loc: source.loc, type: annotation ?? value.type } satisfies Binding;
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
    this.inference.requireInteger(type, source.loc, source.operator);
    return { ...this.node(source.loc, type), kind: "add", operator: source.operator, left, right };
  }
  // `a < b` is `lt(a, b)` for core's lt, which core's prelude holds; within core it is core's own.
  private comparison(source: Extract<SourceExpression, { readonly kind: "comparison" }>, context: Context, expected: Type | undefined): Expression {
    const name = comparisonFunctions[source.operator];
    const { environment } = context;
    const binding = environment.options.prelude?.functions.get(name) ?? environment.functions.get(name) ?? fail(source.loc, `internal error: core has no ${name}`);
    return this.apply({ ...this.node(source.loc, binding.type), kind: "reference", binding }, [source.left, source.right], { loc: source.loc, context, expected });
  }
  private member(source: Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" }>, context: Context, expected: Type | undefined): Expression {
    const capability = capabilityOf(source.receiver, context.environment);
    return capability === undefined ? this.dotted(source, context, expected) : this.perform(source, capability, { context, expected });
  }
  // `util.f` and `util.f(x)` name a function of an imported module; any other dotted form constructs an enum variant.
  private dotted(source: Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" }>, context: Context, expected: Type | undefined): Expression {
    const module = source.receiver.kind === "identifier" ? context.environment.imported(source.receiver.name) : undefined;
    // `p.x` reads a field of a value; `Color.red` names a variant.
    if (module === undefined && source.kind === "dottedAccess" && enumOf(source.receiver, context.environment) === undefined) { return fieldAccess(this.expression(source.receiver, context), source.member, { loc: source.loc, inference: this.inference }); }
    if (module === undefined || isStruct(module.enums.get(source.member))) { return this.construction(source, context, expected); }
    const binding = module.functions.get(source.member);
    if (binding === undefined) { return fail(source.loc, module.enums.has(source.member) ? `${source.member} is a type; name one of its variants` : `unknown function ${source.member} in the imported module`); }
    const callee: Expression = { ...this.node(source.loc, binding.type), kind: "reference", binding };
    return source.kind === "dottedCall" ? this.apply(callee, source.arguments, { loc: source.loc, context, expected }) : callee;
  }
  // `Clock.now(x)` performs an operation; its binding requires the cap, so the call checks the enclosing effects.
  private perform(source: Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" }>, capability: CapabilityDefinition, { context, expected }: { readonly context: Context; readonly expected: Type | undefined }): Expression {
    const operation = capability.operations.find((candidate) => candidate.name === source.member);
    if (operation === undefined) { return fail(source.loc, `unknown operation ${capability.name}.${source.member}`); }
    if (source.kind === "dottedAccess") { return fail(source.loc, `operation ${capability.name}.${source.member} is performed by calling it`); }
    if (capability.implicit && !context.environment.inCore()) { return fail(source.loc, `operation ${capability.name}.${source.member} of an implicit cap is performed only in core`); }
    if (operation.trap) { return fail(source.loc, `trap operation ${capability.name}.${source.member} is not yet performed directly`); }
    return this.performOperation(source.arguments, { capability, operation }, { loc: source.loc, context, expected });
  }
  // The cap's type arguments, Self among them, are inferred from the arguments; the call keeps them as its type arguments.
  private performOperation(sources: readonly SourceExpression[], { capability, operation }: { readonly capability: CapabilityDefinition; readonly operation: CapabilityDefinition["operations"][number] }, { loc, context, expected }: { readonly loc: Loc; readonly context: Context; readonly expected: Type | undefined }): Expression {
    const replacements = this.inference.instantiate(capability.typeParameters, loc);
    const signature = substitute(operation.signature, replacements);
    const binding: Binding = { kind: "operation", name: operation.name, type: signature, loc: operation.loc, capability };
    const call = this.apply({ ...this.node(loc, signature), kind: "reference", binding }, sources, { loc, context, expected });
    return call.kind === "call" ? { ...call, typeArguments: capability.typeParameters.map((parameter) => replacements.get(parameter) ?? parameter) } : call;
  }
  private call(source: Extract<SourceExpression, { readonly kind: "call" }>, context: Context, expected: Type | undefined): Expression {
    const { callee } = source;
    if (callee.kind === "identifier" && isStruct(enumOf(callee, context.environment))) { return this.construction({ kind: "dottedCall", receiver: callee, member: callee.name, arguments: source.arguments, loc: source.loc }, context, expected); }
    return this.apply(this.expression(source.callee, context), source.arguments, { loc: source.loc, context, expected });
  }
  private apply(callee: Expression, sourceArguments: readonly SourceExpression[], { loc, context, expected }: { readonly loc: Loc; readonly context: Context; readonly expected: Type | undefined }): Expression {
    const source = { loc, arguments: sourceArguments };
    const signature = callable(this.inference.resolve(callee.type), source.loc);
    const replacements = this.inference.instantiate(signature.typeParameters, source.loc);
    const instantiated = callable(substitute(signature, replacements), source.loc);
    if (expected !== undefined) { this.inference.compatible(expected, instantiated.result, source.loc); }
    const args = this.arguments(source.arguments, { types: instantiated.parameters, loc: source.loc }, context);
    const instances: Resolution[] = [];
    this.effectRequirements.push({ required: instantiated.effects, allowed: context.effects, environment: context.environment, loc: source.loc, instances });
    return { ...this.node(source.loc, this.inference.resolve(instantiated.result)), kind: "call", callee, arguments: args, typeArguments: signature.typeParameters.map((parameter) => replacements.get(parameter) ?? parameter), instances };
  }
  private construction(source: Dotted, context: Context, expected?: Type): Expression {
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
export const elaborate = (module: Module, options: { readonly defaultInteger: IntegerType; readonly naming?: Naming; readonly resolveImport?: ImportResolver; readonly prelude?: Scope }): ElaboratedModule => new Elaborator(options.defaultInteger, options).module(module);
