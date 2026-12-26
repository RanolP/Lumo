import type { Argument, Binding, Contract, ElaboratedFunction, ElaboratedModule, Expression, Invariant, OperationContract, Statement } from "#src/lumo/typing/elaborated.ts";
import { BranchElaborator, ConditionElaborator, MatchElaborator, bindPlaces, fieldAccess, isStruct, modeArgument, place } from "#src/lumo/typing/match-elaboration.ts";
import type { CapabilityDefinition, FunctionType, ImplDefinition, IntegerType, Resolution, Type } from "#src/lumo/typing/types.ts";
import type { DeclaredHeaders, ImportResolver, Naming, Scope } from "#src/lumo/typing/environment.ts";
import type { Module, Expression as SourceExpression, Statement as SourceStatement } from "#src/lumo/syntax.ts";
import { TypeInference, fail, integerType, modeOf, stringValue, substitute, valueTypeArgument } from "#src/lumo/typing/types.ts";
import { callable, capabilityOf, constructionValues, coreTarget, elementsBlock, elementsType, enumOf, importedFunctions, isPlace, isValue, operatorTarget, passReceiver, qualifiedTarget, ufcsTarget, variantFor } from "#src/lumo/typing/calls.ts";
import { resolveRequirements, settle } from "#src/lumo/typing/resolve.ts";
import type { Cases } from "#src/syntax.ts";
import type { Context } from "#src/lumo/typing/chosen-impls.ts";
import type { Dotted } from "#src/lumo/typing/calls.ts";
import { Environment } from "#src/lumo/typing/environment.ts";
import type { FunctionHeader } from "#src/lumo/typing/signature-syntax.ts";
import type { Requirement } from "#src/lumo/typing/resolve.ts";
import { TreeResolver } from "#src/lumo/typing/elaborated.ts";
import { WithElaborator } from "#src/lumo/typing/chosen-impls.ts";
import { bindParameters } from "#src/lumo/typing/signature-syntax.ts";
import { dispatch } from "#src/syntax.ts";

type Loc = SourceExpression["loc"];
const comparisonFunctions = { "==": "eq", "!=": "ne", "<": "lt", "<=": "le", ">": "gt", ">=": "ge" } as const;
interface ArgumentSlots { readonly types: readonly Type[]; readonly loc: Loc; readonly modes?: FunctionType["modes"] }
const Elaborator = class {
  private readonly defaultInteger: IntegerType;
  private readonly inference = new TypeInference();
  private readonly tree = new TreeResolver(this.inference);
  // Each call's requirements, checked once inference is complete; an impl meets one the enclosing function lacks.
  private readonly effectRequirements: Requirement[] = [];
  private readonly selves = new WeakMap<SourceExpression, Type>();
  private readonly conditions = new ConditionElaborator(this.inference, { expression: (source, context, expected): Expression => this.expression(source, context, expected), requirements: (): Requirement[] => this.effectRequirements });
  private readonly withs = new WithElaborator(this.inference, { expression: (source, context, expected): Expression => this.expression(source, context, expected), requirements: (): Requirement[] => this.effectRequirements, contract: (clauses, contracted): Contract => this.conditions.contract(clauses, contracted), perform: (sources, target, scene): Expression => this.performOperation(sources, target, scene) });
  private readonly matches = new MatchElaborator(this.inference, { expression: (source, context, expected): Expression => this.expression(source, context, expected), block: (source, context, expected): Expression => this.block(source, context, expected) });
  private readonly branches = new BranchElaborator(this.inference, { expression: (source, context, expected): Expression => this.expression(source, context, expected) });
  private readonly options: { readonly naming?: Naming; readonly resolveImport?: ImportResolver; readonly prelude?: Scope };
  public constructor(defaultInteger: IntegerType, options: { readonly naming?: Naming; readonly resolveImport?: ImportResolver; readonly prelude?: Scope }) {
    this.defaultInteger = defaultInteger;
    this.options = options;
  }
  public module(source: Module, declared?: { readonly scope: Scope; readonly headers: DeclaredHeaders }): ElaboratedModule {
    const root = declared?.scope ?? new Environment(undefined, this.options);
    const environment = declared?.headers ?? root.module(source);
    const functions = environment.functions.map((header) => this.function(header));
    const operations = environment.operations.map((header): OperationContract => this.operation(header));
    const invariants = environment.invariants.map((header): Invariant => this.invariant(header));
    for (const [index, found] of resolveRequirements(this.effectRequirements, this.inference, this.defaultInteger).entries()) { this.effectRequirements[index].instances.push(...found); }
    const finished = functions.map((fn) => this.finishFunction(fn));
    const impls = [...root.impls.values()].map((impl) => this.finishImpl(impl));
    return { kind: "module", loc: source.loc, enums: environment.enums, capabilities: environment.capabilities, functions: finished, impls, ...this.finishContracts(operations, invariants), imported: importedFunctions(root).map((binding) => this.tree.binding(binding)), scope: root };
  }
  private finishContracts(operations: readonly OperationContract[], invariants: readonly Invariant[]): Pick<ElaboratedModule, "operationContracts" | "invariants"> {
    return {
      operationContracts: operations.map(({ capability, operation, contract }) => ({ capability, operation, contract: this.tree.contract(contract) })),
      invariants: invariants.map(({ definition, fields, condition }) => ({ definition, fields: fields.map((field) => this.tree.binding(field)), condition: this.tree.condition(condition) })),
    };
  }
  private operation({ capability, source, environment, signature, effects }: DeclaredHeaders["operations"][number]): OperationContract {
    const parameters = bindParameters(source, signature, environment);
    return { capability, operation: source.name, contract: this.conditions.contract(source.ensures ?? [], { parameters, result: signature.result, context: { environment, effects } }) };
  }
  private finishImpl(impl: ImplDefinition): ImplDefinition {
    return { ...impl, methods: impl.methods.map((method) => ({ operation: method.operation, binding: this.tree.binding(method.binding) })) };
  }
  private invariant({ definition, environment, condition }: DeclaredHeaders["invariants"][number]): Invariant {
    const scope = new Environment(environment);
    const fields = definition.variants.flatMap((variant) => variant.fields).flatMap((field): readonly Binding[] => field.name === undefined ? [] : [{ kind: "field", name: field.name, type: field.type, loc: field.loc }]);
    for (const field of fields) { scope.bindUnique(field); }
    return { definition, fields, condition: this.conditions.condition(condition, { environment: scope, effects: [], condition: true }) };
  }
  private function(header: FunctionHeader): ElaboratedFunction {
    const parameters = bindParameters(header.source, header.signature, header.environment);
    const body = this.expression(header.source.body, { environment: header.environment, effects: header.signature.effects, ...header.abort === undefined ? {} : { abort: header.abort }, ...header.abortRefused === undefined ? {} : { abortRefused: header.abortRefused } }, header.signature.result);
    const { ensures } = header.source;
    const contract = ensures === undefined ? {} : { contract: this.conditions.contract(ensures, { parameters, result: header.signature.result, context: { environment: header.environment, effects: header.signature.effects } }) };
    return { kind: "function", binding: header.binding, signature: header.signature, parameters, body, bodySlotMode: "computation", ...header.inline === undefined ? {} : { inline: header.inline }, ...contract, loc: header.source.loc };
  }
  private finishFunction(fn: ElaboratedFunction): ElaboratedFunction {
    return { kind: "function", binding: this.tree.binding(fn.binding), signature: fn.signature, parameters: fn.parameters.map((parameter) => this.tree.binding(parameter)), body: this.tree.expression(fn.body), bodySlotMode: "computation", ...fn.inline === undefined ? {} : { inline: fn.inline }, ...fn.contract === undefined ? {} : { contract: this.tree.contract(fn.contract) }, loc: fn.loc };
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
      match: (node) => this.matches.match(node, { context, expected }),
      if: (node) => this.branches.branch(node, { context, expected }),
      logical: (node) => this.branches.branch(node, { context, expected }),
      not: (node) => this.branches.branch(node, { context, expected }),
      closure: (node) => this.closure(node, context),
      add: (node) => this.add(node, context, expected),
      comparison: (node) => this.comparison(node, context, expected),
      coreOperation: (node) => this.settled(this.performOperation(node.arguments, { ...coreTarget([node.capability, node.member], context.environment, node.loc), self: this.selves.get(node) }, { loc: node.loc, context, expected })),
      elements: (node) => { const self = elementsType(node, { environment: context.environment, inference: this.inference, expected }); return this.expression(elementsBlock(node, (operation) => { this.selves.set(operation, self); return operation; }), context, self); },
      call: (node) => this.chosen(node.impls, this.call(node, context, expected), context),
      dottedAccess: (node) => this.member(node, context, expected),
      dottedCall: (node) => this.chosen(node.impls, this.member(node, context, expected), context),
      return: (node) => context.result === undefined ? fail(node.loc, "return is written only in an ensures") : { ...this.node(node.loc, context.result.type), kind: "reference", binding: context.result },
      recordConstruction: (node) => this.construction(node, context, expected),
      real: (node) => this.leaf(node, context),
      string: (node) => this.leaf(node, context),
      integer: (node) => this.leaf(node, context),
      unit: (node) => this.leaf(node, context),
      identifier: (node) => this.leaf(node, context),
      assign: (node) => this.assign(node, context),
      with: (node) => this.withs.with(node, context, expected),
      abort: (node) => this.withs.abort(node, context),
      modeArgument: (node) => fail(node.loc, `${node.mode} is written only before a call's argument`),
    };
    return dispatch(source, cases);
  }
  private chosen(impls: Extract<SourceExpression, { readonly kind: "call" }>["impls"], call: Expression, context: Context): Expression {
    if (impls !== undefined) { this.conditions.choose(impls, call, context); }
    return call;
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
    return fieldAccess(this.expression(source.receiver, context), source.index, { loc: source.loc, inference: this.inference, environment: context.environment });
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
    const scope: Context = { ...context, environment: new Environment(context.environment) };
    const statements: Statement[] = [];
    for (const [index, statement] of source.statements.entries()) {
      if (statement.kind === "let" && statement.pattern.kind !== "variablePattern") {
        const result = this.matches.patternLet(statement, { ...source, statements: source.statements.slice(index + 1) }, { context: scope, expected });
        return { ...this.node(source.loc, result.type), kind: "block", statements, result };
      }
      statements.push(this.statement(statement, scope));
    }
    const result = source.result === undefined ? undefined : this.expression(source.result, scope, expected);
    return { ...this.node(source.loc, result?.type ?? { kind: "unit" }), kind: "block", statements, result };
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
  // `self.pos = e` writes a place of a mut or let parameter.
  private assign(source: Extract<SourceExpression, { readonly kind: "assign" }>, context: Context): Expression {
    const target = place(source.target, context.environment, this.inference);
    if (target.place.binding.mode === undefined) { return fail(source.target.loc, `only mut and let parameters are assigned; ${target.place.binding.name} is neither`); }
    const value = this.expression(source.value, context, target.read.type);
    return { ...this.node(source.loc, { kind: "unit" }), kind: "assign", place: target.place, value };
  }
  private closure(source: Extract<SourceExpression, { readonly kind: "closure" }>, context: Context): Expression {
    if (source.parameters.some((parameter) => parameter.mode !== "value")) { return fail(source.loc, "closures do not yet take mut or let parameters"); }
    const environment = new Environment(context.environment);
    const signature = environment.resolveSignature(source, environment);
    const parameters = bindParameters(source, signature, environment);
    // The body meets requirements by the closure's own effects, then by what it captures: the withs and bounds around it.
    // A closure in a fn! fn may abort too; LTIR keeps it from leaving the clause.
    const body = this.expression(source.body, { environment, effects: [...signature.effects, ...context.effects], chosen: context.chosen?.map((around) => ({ ...around, inherited: true as const })), ...context.abort === undefined ? {} : { abort: context.abort }, ...context.directAbort === undefined ? {} : { directAbort: context.directAbort }, ...context.condition === undefined ? {} : { condition: context.condition }, ...context.result === undefined ? {} : { result: context.result } }, signature.result);
    return { ...this.node(source.loc, signature), kind: "closure", signature, parameters, body };
  }
  // `a + b` is `<typeof(a) as Add>.add(a, b)`, found as UFCS finds a cap operation's; an integer a gives b and the result
  // Its type, as Rust's built-in operators do. The result is known once the operands are: `(a + b).cents`.
  private add(source: Extract<SourceExpression, { readonly kind: "add" }>, context: Context, expected: Type | undefined): Expression {
    const call = this.performOperation([source.left, source.right], operatorTarget(source.operator, context.environment, source.loc), { loc: source.loc, context, expected });
    if (call.kind !== "call") { return call; }
    const [self, right, output] = call.typeArguments;
    if (this.inference.integral(self)) { for (const type of [right, output]) { this.inference.unify(self, type, source.loc); } }
    return this.settled(call);
  }
  private settled(call: Expression): Expression { settle(this.effectRequirements.slice(-1), this.inference); return { ...call, type: this.inference.resolve(call.type) }; }
  // `a < b` is `lt(a, b)` for core's lt, which core's prelude holds; within core it is core's own.
  private comparison(source: Extract<SourceExpression, { readonly kind: "comparison" }>, context: Context, expected: Type | undefined): Expression {
    const name = comparisonFunctions[source.operator];
    const { environment } = context;
    const binding = environment.options.prelude?.functions.get(name) ?? environment.functions.get(name) ?? fail(source.loc, `internal error: core has no ${name}`);
    return this.apply({ ...this.node(source.loc, binding.type), kind: "reference", binding }, [source.left, source.right], { loc: source.loc, context, expected });
  }
  private member(source: Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" }>, context: Context, expected: Type | undefined): Expression {
    if (source.kind === "dottedCall" && isValue(source.receiver, context.environment)) { return this.ufcs(source, context, expected); }
    const qualified = qualifiedTarget(source, { environment: context.environment, effects: context.effects, inference: this.inference, loc: source.loc });
    if (qualified !== undefined) { return qualified.kind === "function" ? this.named(qualified.binding, source, { context, expected }) : this.performOperation(source.kind === "dottedCall" ? source.arguments : [], qualified, { loc: source.loc, context, expected }); }
    const capability = capabilityOf(source.receiver, context.environment);
    return capability === undefined ? this.dotted(source, context, expected) : this.perform(source, capability, { context, expected });
  }
  // `util.f` and `util.f(x)` name an imported module's function, which named gives or calls; other forms build a variant.
  private dotted(source: Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" }>, context: Context, expected: Type | undefined): Expression {
    const module = source.receiver.kind === "identifier" ? context.environment.imported(source.receiver.name) : undefined;
    // `p.x` reads a field of a value; `Color.red` names a variant.
    if (module === undefined && source.kind === "dottedAccess" && enumOf(source.receiver, context.environment) === undefined) { return fieldAccess(this.expression(source.receiver, context), source.member, { loc: source.loc, inference: this.inference, environment: context.environment }); }
    if (module === undefined || isStruct(module.enums.get(source.member))) { return this.construction(source, context, expected); }
    const binding = module.functions.get(source.member);
    if (binding === undefined) { return fail(source.loc, module.enums.has(source.member) ? `${source.member} is a type; name one of its variants` : `unknown function ${source.member} in the imported module`); }
    return this.named(binding, source, { context, expected });
  }
  private named(binding: Binding, source: Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" }>, { context, expected }: { readonly context: Context; readonly expected: Type | undefined }): Expression {
    const callee: Expression = { ...this.node(source.loc, binding.type), kind: "reference", binding };
    return source.kind === "dottedCall" ? this.apply(callee, source.arguments, { loc: source.loc, context, expected }) : callee;
  }
  // `Clock.now(x)` performs an operation; its binding requires the cap, so the call checks the enclosing effects.
  private perform(source: Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" }>, capability: CapabilityDefinition, { context, expected }: { readonly context: Context; readonly expected: Type | undefined }): Expression {
    const operation = capability.operations.find((candidate) => candidate.name === source.member);
    if (operation === undefined) { return fail(source.loc, `unknown operation ${capability.name}.${source.member}`); }
    if (source.kind === "dottedAccess") { return fail(source.loc, `operation ${capability.name}.${source.member} is performed by calling it`); }
    if (capability.implicit && !context.environment.inCore()) { return fail(source.loc, `operation ${capability.name}.${source.member} of an implicit cap is performed only in core`); }
    return this.performOperation(source.arguments, { capability, operation }, { loc: source.loc, context, expected });
  }
  // The cap's type arguments, Self among them, are inferred from the arguments; the call keeps them as its type arguments. A
  // Known Self chooses the impl before the arguments, whose types it may then give: `Vec#{#{1}}`'s inner literal.
  private performOperation(sources: readonly SourceExpression[], { capability, operation, self }: { readonly capability: CapabilityDefinition; readonly operation: CapabilityDefinition["operations"][number]; readonly self?: Type }, { loc, context, expected }: { readonly loc: Loc; readonly context: Context; readonly expected: Type | undefined }): Expression {
    const replacements = this.inference.instantiate(capability.typeParameters, loc);
    if (self !== undefined) { this.inference.unify(replacements.get(capability.typeParameters[0]) ?? self, self, loc); settle([{ required: operation.signature.effects.slice(0, 1).map((effect) => substitute(effect, replacements)), allowed: context.effects, environment: context.environment, loc, chosen: context.chosen ?? [] }], this.inference); }
    const signature = substitute(operation.signature, replacements);
    const binding: Binding = { kind: "operation", name: operation.name, type: signature, loc: operation.loc, capability };
    const call = this.apply({ ...this.node(loc, signature), kind: "reference", binding }, sources, { loc, context, expected });
    return call.kind === "call" ? { ...call, typeArguments: capability.typeParameters.map((parameter) => replacements.get(parameter) ?? parameter) } : call;
  }
  // `a.f(x)` performs the operation f with a first; when f takes its first parameter as mut, a is passed as `mut a`, and a
  // Receiver that is not a place is held in a hidden local whose changed value is dropped.
  private ufcs(source: Extract<SourceExpression, { readonly kind: "dottedCall" }>, context: Context, expected: Type | undefined): Expression {
    const { environment } = context;
    const placed = isPlace(source.receiver, environment);
    const receiver = placed ? place(source.receiver, environment, this.inference).read : this.expression(source.receiver, context);
    const target = ufcsTarget(source.member, receiver.type, { environment, effects: context.effects, inference: this.inference, loc: source.loc });
    const binding: Binding = { kind: "local", name: "receiver#", type: receiver.type, loc: receiver.loc };
    const first: SourceExpression = placed ? source.receiver : { kind: "identifier", name: binding.name, loc: receiver.loc };
    if (!placed) { environment.bindLocal(binding); }
    const call = target.kind === "operation" ? this.performOperation([passReceiver(first, target), ...source.arguments], target, { loc: source.loc, context, expected }) : this.named(target.binding, { ...source, arguments: [passReceiver(first, target), ...source.arguments] }, { context, expected });
    return placed ? call : { ...this.node(source.loc, call.type), kind: "block", statements: [{ kind: "let", loc: receiver.loc, binding, value: receiver, slotMode: "computation" }], result: call };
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
    const args = bindPlaces(this.arguments(source.arguments, { types: instantiated.parameters, loc: source.loc, modes: instantiated.modes }, context), context.environment, source.loc);
    const instances: Resolution[] = [];
    this.effectRequirements.push({ required: instantiated.effects, allowed: context.effects, environment: context.environment, loc: source.loc, instances, chosen: context.chosen ?? [], ...context.condition === undefined ? {} : { condition: context.condition } });
    return { ...this.node(source.loc, this.inference.resolve(instantiated.result)), kind: "call", callee, arguments: args, typeArguments: signature.typeParameters.map((parameter) => replacements.get(parameter) ?? parameter), instances };
  }
  private construction(source: Dotted, context: Context, expected?: Type): Expression {
    const { definition, variant } = variantFor(source, context.environment);
    const replacements = this.inference.instantiate(definition.typeParameters, source.loc);
    const type: Type = { kind: "enum", definition, arguments: definition.typeParameters.map((parameter) => replacements.get(parameter) ?? parameter) };
    if (expected !== undefined) { this.inference.unify(expected, type, source.loc); }
    const fields = variant.fields.map((field) => substitute(field.type, replacements));
    const values = constructionValues(source, { definition, variant }, context.environment);
    const args = this.arguments(values, { types: fields, loc: source.loc }, context);
    return { ...this.node(source.loc, this.inference.resolve(type)), kind: "variant", variant, fields: args, fieldEvaluationOrder: source.kind === "recordConstruction" ? source.fields.map((field) => variant.fields.findIndex((declared) => declared.name === field.name)) : args.map((_arg, index) => index) };
  }
  private arguments(sources: readonly SourceExpression[], slots: ArgumentSlots, context: Context): readonly Argument[] {
    if (sources.length !== slots.types.length) { return fail(slots.loc, `wrong arity: expected ${slots.types.length} arguments, got ${sources.length}`); }
    return sources.map((source, index) => {
      const mode = slots.modes?.[index] ?? "value";
      if (source.kind === "modeArgument" || mode !== "value") { return modeArgument(source, { mode, slot: slots.types[index] }, { environment: context.environment, inference: this.inference }); }
      const expression = this.expression(source, context, slots.types[index]);
      const slotType = this.inference.resolve(slots.types[index]);
      return { expression, slotType, slotMode: modeOf(slotType) };
    });
  }
};
export const elaborate = (module: Module, options: { readonly defaultInteger: IntegerType; readonly naming?: Naming; readonly resolveImport?: ImportResolver; readonly prelude?: Scope; readonly declared?: { readonly scope: Scope; readonly headers: DeclaredHeaders } }): ElaboratedModule => new Elaborator(options.defaultInteger, options).module(module, options.declared);
export { declareModule } from "#src/lumo/typing/environment.ts";
