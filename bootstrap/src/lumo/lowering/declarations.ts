import type { Argument, Binding, ElaboratedFunction, ElaboratedModule, Expression, Pattern as LumoPattern, Statement } from "#src/lumo/typing/elaborated.ts";
import type { Comput, EffectReference, MatchCase, NameValue, Pattern, Type, Value } from "#src/syntax.ts";
import type { InlineMethod, Type as LumoType } from "#src/lumo/typing/types.ts";
import { MatchMatrix, needsDecision, tuplePattern, unroll } from "#src/lumo/lowering/tuple-matching.ts";
import type { MatchRow, MatchSubject } from "#src/lumo/lowering/tuple-matching.ts";
import { abortStep, heldHandlers, performTarget, suppliedBlock, suppliedCall } from "#src/lumo/lowering/resolutions.ts";
import { arithmeticCapabilities, enumName, enumTag, lowerType, runtimeEffects } from "#src/lumo/lowering/signatures.ts";
import { callValues, containsCell, holdsCell, isRecursive, passedToParameter, patternBindings } from "#src/lumo/lowering/captures.ts";
import { calledEffects, calleeEffects, capturedNames, closureCalls, functionRequirements, heldOutsideClosures, heldRequirements, importedCapabilities, instantiated, runtimeKey, runtimeName } from "#src/lumo/lowering/integers.ts";
import { fail, unreachable } from "#src/diagnostic.ts";
import type { CaptureAnalysis } from "#src/lumo/lowering/captures.ts";
import { describeCapability } from "#src/types/describe.ts";
import { modeOf } from "#src/lumo/typing/types.ts";

type FunctionSource = Pick<ElaboratedFunction, "signature" | "parameters" | "body" | "loc">;
interface CaptureScope {
  readonly captures: Readonly<ReadonlyMap<Binding, readonly string[]>>;
  readonly typeNames: readonly string[];
  readonly runtime?: Readonly<ReadonlyMap<string, string>>;
  // The names of the enclosing function's own requirements, which a with or a call's impl may shadow in runtime.
  readonly functionRuntime?: Readonly<ReadonlyMap<string, string>>;
  readonly boxed?: boolean;
  // A clause of an impl written in a with names what it requires as the with does, so the with hands it over.
  readonly clause?: boolean;
  // The handlers of the withs around that chose an impl that may abort or wrote one in place: a closure made in their
  // Scope holds them rather than rebuilding the impl.
  readonly held?: Readonly<ReadonlyMap<string, string>>;
  // In a clause of an impl written in a with whose block changes places: their values from before it, which an abort
  // Gives back with its own.
  readonly abortCarry?: readonly Value[];
}
interface ValueInsertion {
  readonly next: (value: Value) => Comput;
  readonly slot?: LumoType;
  readonly captures?: readonly string[];
}
interface BodySlot {
  readonly scope: CaptureScope;
  readonly slot: LumoType;
  readonly resultCaptures?: readonly string[];
}
const distinct = (items: readonly string[]): readonly string[] => [...new Set(items)];
const freshName = (name: string, used: Readonly<Set<string>>): string => {
  const candidate = used.has(name) ? freshName(`${name}$`, used) : name;
  used.add(candidate);
  return candidate;
};
const BodyLowering = class {
  private readonly module: ElaboratedModule;
  private readonly moduleName: string;
  private readonly analysis: Readonly<InstanceType<typeof CaptureAnalysis>>;
  private readonly effects: ReadonlyMap<Binding, readonly EffectReference[]>;
  private readonly imported: ReadonlyMap<Binding, readonly EffectReference[]>;
  private readonly names = new Map<Binding, string>();
  private readonly used: Set<string>;
  private readonly aborting: ReadonlySet<string>;
  public constructor(module: ElaboratedModule, moduleName: string, options: { readonly analysis: Readonly<InstanceType<typeof CaptureAnalysis>>; readonly effects: Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>; readonly imported: Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>; readonly aborting: Readonly<ReadonlySet<string>> }) {
    this.effects = options.effects;
    this.imported = options.imported;
    this.module = module;
    this.moduleName = moduleName;
    this.analysis = options.analysis;
    this.aborting = options.aborting;
    this.used = new Set(["_", ...module.functions.map((fn) => fn.binding.name), ...module.imported.map((binding) => binding.name)]);
  }
  private name(binding: Binding): string {
    if (binding.kind === "function") { return binding.name; }
    const existing = this.names.get(binding);
    if (existing !== undefined) { return existing; }
    const name = freshName(binding.name, this.used);
    this.names.set(binding, name);
    return name;
  }
  // A closure names what it holds as the function it is made in does; the rest, by the names in place.
  private captures(expression: Expression, scope: CaptureScope): readonly string[] {
    const held = heldRequirements(expression, { module: this.module, effects: this.effects }).map(({ effect, inClosure }) => (inClosure ? scope.held?.get(runtimeKey(effect)) ?? (scope.functionRuntime ?? scope.runtime)?.get(runtimeKey(effect)) : scope.runtime?.get(runtimeKey(effect))) ?? describeCapability(effect));
    return distinct([...this.analysis.expression(expression, new Map()).flatMap((binding) => scope.captures.get(binding) ?? []), ...held]);
  }
  // A function that requires a cap with an fn! operation, or a closure that holds one, may not return: it is fn!.
  private functionRuntime(source: FunctionSource, outer: CaptureScope): { readonly scope: CaptureScope; readonly effects: readonly EffectReference[]; readonly aborts: boolean } {
    const typeNames = [...outer.typeNames, ...source.signature.typeParameters.map((parameter) => parameter.name)];
    const { required, captured } = functionRequirements(source, { module: this.module, effects: this.effects });
    // A closure that calls through a handler it holds from a with around it aborts out of itself when that handler does.
    const held = outer.boxed === true ? calledEffects(source.body, this.effects).filter((effect) => outer.held?.has(runtimeKey(effect)) === true) : [];
    const aborts = [...required, ...held].some((effect) => this.aborting.has(effect.capability));
    const effects = outer.boxed === true ? [] : this.namedEffects(required, captured, outer);
    const runtime = outer.boxed === true ? outer.runtime : new Map(effects.map((effect) => [runtimeKey(effect), effect.name ?? describeCapability(effect)]));
    return { scope: { captures: new Map(outer.captures), typeNames, runtime, functionRuntime: outer.boxed === true ? outer.functionRuntime : runtime, boxed: outer.boxed, ...outer.abortCarry === undefined ? {} : { abortCarry: outer.abortCarry } }, effects, aborts };
  }
  // A clause names a requirement the with hands over by the with's name for it, and a captured one by the name its callers
  // Pass it by.
  private namedEffects(required: readonly EffectReference[], captured: readonly EffectReference[], outer: CaptureScope): readonly EffectReference[] {
    const named = new Set(captured.map((effect) => runtimeKey(effect)));
    const passed = (effect: EffectReference): string | undefined => { const name = outer.runtime?.get(runtimeKey(effect)); return outer.clause === true && name !== undefined && name !== describeCapability(effect) ? name : undefined; };
    const effects = required.map((effect) => {
      const name = passed(effect) ?? (named.has(runtimeKey(effect)) ? runtimeName(effect, this.module.functions.map((fn) => fn.binding.name)) : undefined);
      return name === undefined ? effect : { kind: effect.kind, loc: effect.loc, capability: effect.capability, args: effect.args, name };
    });
    for (const effect of effects) { if (effect.name !== undefined) { this.used.add(effect.name); } }
    return effects;
  }
  public function(source: FunctionSource, outer: CaptureScope): Extract<Comput, { readonly kind: "function" }> {
    if (source.signature.effects.some((effect) => effect.kind !== "capability")) { return fail(source.loc, "effect lowering is not yet supported"); }
    const runtime = this.functionRuntime(source, outer);
    const scope = { ...runtime.scope, captures: new Map(runtime.scope.captures) };
    const usedCaptures = new Set([...this.module.enums.map((definition) => enumName(definition)), ...scope.typeNames, ...[...outer.captures.values()].flat()]);
    // A closure's box parameters take the captures the fn parameter it is passed to gives them; others take a capture variable.
    const captured = source.parameters.filter((parameter) => holdsCell(parameter.type) && !outer.captures.has(parameter)).map((parameter) => {
      const name = freshName("c", usedCaptures);
      scope.captures.set(parameter, [name]);
      return { name, kindAnnotation: "capture", loc: parameter.loc };
    });
    const parameters = source.parameters.map((parameter) => ({ loc: parameter.loc, name: this.name(parameter), type: lowerType(parameter.type, parameter.loc, { captures: scope.captures.get(parameter) }) }));
    const result: Type = { kind: "return", loc: source.body.loc, value: lowerType(source.signature.result, source.body.loc, { captures: this.captures(source.body, scope) }) };
    return { kind: "function", loc: source.loc, aborts: runtime.aborts, effects: runtime.effects, typeParameters: [...source.signature.typeParameters, ...captured], parameters, result, body: this.computation(source.body, scope, source.signature.result) };
  }
  private tuple(expression: Extract<Expression, { readonly kind: "tuple" }>, scope: CaptureScope, insertion: ValueInsertion): Comput {
    return this.arguments(expression.fields, expression.fields.map((_field, index) => index), { scope, captures: insertion.captures, next: (items) => insertion.next({ kind: "assertValue", loc: expression.loc, value: { kind: "tuple", loc: expression.loc, items }, type: lowerType(expression.type, expression.loc, { captures: insertion.captures ?? this.captures(expression, scope) }) }) });
  }
  private variant(expression: Extract<Expression, { readonly kind: "variant" }>, scope: CaptureScope, insertion: ValueInsertion): Comput {
    const definition = expression.type.kind === "enum" ? expression.type.definition : undefined;
    if (definition === undefined) { return fail(expression.loc, "variant has no enum declaration"); }
    const captures = this.variantCaptures(expression, scope, insertion.captures);
    const tag: Value = { kind: "tag", loc: expression.loc, value: enumTag(definition, expression.variant.name, this.moduleName) };
    return this.arguments(expression.fields, expression.fieldEvaluationOrder, { scope, captures: isRecursive(definition) ? captures : undefined, next: (fields) => {
      const value: Value = fields.length === 0 ? tag : { kind: "tuple", loc: expression.loc, items: [tag, ...fields] };
      return insertion.next(isRecursive(definition) ? { kind: "assertValue", loc: expression.loc, value: { kind: "roll", loc: expression.loc, value }, type: lowerType(expression.type, expression.loc, { captures }) } : value);
    } });
  }
  // A recursive variant captures what its fields hold and the Alloc it is built from; each field widens to that set.
  private variantCaptures(expression: Extract<Expression, { readonly kind: "variant" }>, scope: CaptureScope, expected?: readonly string[]): readonly string[] {
    return expected ?? this.captures(expression, scope);
  }
  private reference(expression: Extract<Expression, { readonly kind: "reference" }>, slot: LumoType, scope: CaptureScope): Value {
    const value: Value = { kind: "name", loc: expression.loc, name: this.name(expression.binding) };
    if (expression.mode === "computation" && slot.kind === "box" && (this.effects.get(expression.binding)?.length ?? 0) > 0) {
      const parameters = slot.type.parameters.map((type): Binding => ({ kind: "parameter", loc: expression.loc, name: freshName("arg", this.used), type }));
      const args = parameters.map((binding): Argument => ({ expression: { kind: "reference", loc: binding.loc, binding, type: binding.type, mode: modeOf(binding.type) }, slotType: binding.type, slotMode: modeOf(binding.type) }));
      return this.closure({ kind: "closure", loc: expression.loc, mode: "value", type: slot, signature: slot.type, parameters, body: { kind: "call", loc: expression.loc, mode: modeOf(slot.type.result), type: slot.type.result, callee: expression, typeArguments: slot.type.typeParameters, arguments: args, instances: [] } }, scope);
    }
    return expression.mode === "computation" && slot.kind === "box" ? { kind: "thunk", loc: expression.loc, body: { kind: "force", loc: expression.loc, value } } : value;
  }
  private closure(expression: Extract<Expression, { readonly kind: "closure" }>, scope: CaptureScope): Value {
    if (!passedToParameter(expression) && (expression.parameters.some((parameter) => holdsCell(parameter.type)) || containsCell(expression.signature.result))) { return fail(expression.loc, "closures with box-containing parameters or results are not yet supported"); }
    return { kind: "thunk", loc: expression.loc, body: this.function(expression, { ...scope, runtime: new Map([...scope.functionRuntime ?? scope.runtime ?? [], ...scope.held ?? []]), boxed: true }) };
  }
  private value(expression: Expression, scope: CaptureScope, insertion: ValueInsertion): Comput {
    switch (expression.kind) {
      case "reference": { return insertion.next(this.reference(expression, insertion.slot ?? expression.type, scope)); }
      case "unit": case "assign": { return expression.kind === "assign" ? fail(expression.loc, "internal error: an assignment reached LMIR lowering") : insertion.next({ kind: "tuple", loc: expression.loc, items: [] }); }
      case "tuple": { return this.tuple(expression, scope, insertion); }
      case "variant": { return this.variant(expression, scope, insertion); }
      case "closure": { return insertion.next(this.closure(expression, scope)); }
      // A literal becomes its tag: an integer's tag is its value in decimal, a string's its text.
      case "integer": case "string": { return insertion.next({ kind: "assertValue", loc: expression.loc, value: { kind: "tag", loc: expression.loc, value: expression.kind === "string" ? expression.value : BigInt(expression.text.replace(/[ui](?:8|16|32|64|size)$/u, "").replaceAll("_", "")).toString() }, type: lowerType(expression.type, expression.loc) }); }
      case "add": case "abort":
      case "call": case "block": case "match": {
        const name = freshName("t", this.used);
        return { kind: "let", loc: expression.loc, name, value: this.settled(expression, scope, insertion.slot ?? expression.type), body: insertion.next({ kind: "name", loc: expression.loc, name }) };
      }
      default: { return unreachable(expression); }
    }
  }
  private arguments(args: readonly Argument[], order: readonly number[], context: { readonly scope: CaptureScope; readonly next: (values: readonly Value[]) => Comput; readonly captures?: readonly string[]; readonly values?: Readonly<ReadonlyMap<number, Value>> }): Comput {
    const { scope, next, values = new Map<number, Value>() } = context;
    const index = order.at(0);
    if (index === undefined) { return next(args.map((_argument, position) => values.get(position) ?? fail(args[position].expression.loc, "missing lowered argument"))); }
    const argument = args[index];
    return this.value(argument.expression, scope, { next: (value) => this.arguments(args, order.slice(1), { ...context, values: new Map([...values, [index, value]]) }), slot: argument.slotType, captures: containsCell(argument.slotType) ? context.captures : undefined });
  }
  private pattern(source: LumoPattern): Pattern {
    switch (source.kind) {
      case "wildcard": { return { kind: "capturePattern", loc: source.loc, name: freshName("_", this.used) }; }
      case "binding": { return { kind: "capturePattern", loc: source.loc, name: this.name(source.binding) }; }
      case "tuple": { return { kind: "tuplePattern", loc: source.loc, items: source.fields.map((field) => this.pattern(field)) }; }
      case "variant": {
        if (source.type.kind !== "enum") { return fail(source.loc, "variant pattern requires an enum"); }
        const tag: Pattern = { kind: "tagPattern", loc: source.loc, value: enumTag(source.type.definition, source.variant.name, this.moduleName) };
        return source.fields.length === 0 ? tag : { kind: "tuplePattern", loc: source.loc, items: [tag, ...source.fields.map((field) => this.pattern(field))] };
      }
      default: { return unreachable(source); }
    }
  }
  private matrixLeaf(row: MatchRow, subjects: readonly MatchSubject[], context: BodySlot): Comput {
    const bindings = [...row.bindings, ...row.patterns.flatMap((pattern, index): readonly (readonly [Binding, MatchSubject])[] => pattern.kind === "binding" ? [[pattern.binding, subjects[index]]] : [])];
    for (const [binding, subject] of bindings) { this.names.set(binding, subject.value.name); }
    const scope = { ...context.scope, captures: new Map([...context.scope.captures, ...bindings.map(([binding, subject]): [Binding, readonly string[]] => [binding, subject.captures])]) };
    return this.armBody(row.body, { ...context, scope });
  }
  private matchValue(expression: Extract<Expression, { readonly kind: "match" }>, context: BodySlot & { readonly value: Value }): Comput {
    const { scope, value } = context;
    if (value.kind !== "name") {
      const temporary = freshName("t", this.used);
      return { kind: "let", loc: expression.subject.loc, name: temporary, value: { kind: "return", loc: expression.subject.loc, value }, body: this.matchValue(expression, { ...context, value: { kind: "name", loc: expression.subject.loc, name: temporary } }) };
    }
    if (expression.arms.some((arm) => needsDecision(arm.pattern))) {
      const matrix = new MatchMatrix({ fresh: (name): string => freshName(name, this.used), tag: (definition, variant): string => enumTag(definition, variant, this.moduleName), leaf: (row, subjects): Comput => this.matrixLeaf(row, subjects, context) });
      return matrix.matrix(expression.arms.map((arm) => ({ loc: arm.loc, patterns: [arm.pattern], body: arm.body, bindings: [] })), [{ value, type: expression.subject.type, captures: this.captures(expression.subject, scope) }], expression.loc);
    }
    return unroll(value, expression.subject.type, { fresh: () => freshName("raw", this.used), next: (raw) => ({ kind: "match", loc: expression.loc, value: raw, cases: expression.arms.map((arm) => this.matchCase(arm, { ...context, subject: value, captures: this.captures(expression.subject, scope) })) }) });
  }
  private matchCase(arm: Extract<Expression, { readonly kind: "match" }>["arms"][number], context: BodySlot & { readonly subject: NameValue; readonly captures: readonly string[] }): MatchCase {
    const pattern = this.pattern(arm.pattern);
    if (arm.pattern.kind === "binding" && arm.pattern.type.kind === "enum" && isRecursive(arm.pattern.type.definition)) { this.names.set(arm.pattern.binding, context.subject.name); }
    const scope = { ...context.scope, captures: new Map([...context.scope.captures, ...patternBindings(arm.pattern).map((binding): [Binding, readonly string[]] => [binding, context.captures])]) };
    return { loc: arm.loc, pattern, body: this.armBody(arm.body, { ...context, scope }) };
  }
  private armBody(expression: Expression, context: BodySlot): Comput {
    const body = this.computation(expression, context.scope, context.slot);
    const own = this.captures(expression, context.scope);
    const captures = context.resultCaptures ?? own;
    return containsCell(context.slot) && captures.some((capture) => !own.includes(capture)) ? this.pinResult(body, lowerType(context.slot, expression.loc, { captures })) : body;
  }
  private pinResult(expression: Comput, type: Type): Comput {
    if (expression.kind === "return") {
      const value = expression.value.kind === "assertValue" && expression.value.value.kind === "roll" ? expression.value.value : expression.value;
      return { ...expression, value: { kind: "assertValue", loc: expression.value.loc, value, type } };
    }
    if (expression.kind === "let") { return { ...expression, body: this.pinResult(expression.body, type) }; }
    if (expression.kind === "match") { return { ...expression, cases: expression.cases.map((arm) => ({ ...arm, body: this.pinResult(arm.body, type) })) }; }
    const name = freshName("t", this.used);
    return { kind: "let", loc: expression.loc, name, value: expression, body: { kind: "return", loc: expression.loc, value: { kind: "assertValue", loc: expression.loc, value: { kind: "name", loc: expression.loc, name }, type } } };
  }
  // A let gives its name the enum type it has in Lumo, not the type of the one variant each path builds.
  private settled(expression: Expression, scope: CaptureScope, type: LumoType): Comput { const value = this.computation(expression, scope, type); return type.kind === "enum" && !containsCell(type) ? this.pinResult(value, lowerType(type, expression.loc)) : value; }
  private match(expression: Extract<Expression, { readonly kind: "match" }>, scope: CaptureScope, slot: LumoType): Comput {
    return this.value(expression.subject, scope, { next: (value) => this.matchValue(expression, { scope, slot, value: tuplePattern(expression.arms.map((arm) => arm.pattern)) ? { kind: "assertValue", loc: value.loc, value, type: lowerType(expression.subject.type, value.loc, { captures: this.captures(expression.subject, scope) }) } : value, resultCaptures: this.captures(expression, scope) }) });
  }
  private statements(statements: readonly Statement[], block: Pick<Extract<Expression, { readonly kind: "block" }>, "result" | "loc">, context: BodySlot): Comput {
    const { scope, slot } = context;
    const first = statements.at(0);
    if (first === undefined) { return block.result === undefined ? { kind: "return", loc: block.loc, value: { kind: "tuple", loc: block.loc, items: [] } } : this.computation(block.result, scope, slot); }
    if (first.kind === "expressionStatement") { return { kind: "let", loc: first.loc, name: "_", value: this.computation(first.expression, scope), body: this.statements(statements.slice(1), block, { scope, slot }) }; }
    const value = this.settled(first.value, scope, first.binding.type);
    const name = this.name(first.binding);
    const local = { ...scope, captures: new Map([...scope.captures, [first.binding, this.captures(first.value, scope)]]) };
    return { kind: "let", loc: first.loc, name, value, body: this.statements(statements.slice(1), block, { scope: local, slot }) };
  }
  // A fn of an impl written in a with is the with's clause, lowered where the with is; its abort goes to that with. Its
  // Function is fn! exactly when its operation is.
  private inlineClause(method: InlineMethod, aborts: boolean, scope: CaptureScope): Comput {
    return { ...this.function({ signature: method.signature, parameters: method.parameters, body: method.body, loc: method.loc }, { ...scope, clause: true }), aborts };
  }
  // A block whose withs chose impls runs inside the handlers they build; a with's block that changes places gives their
  // Values from before it to an abort of an impl written in the with.
  private block(expression: Extract<Expression, { readonly kind: "block" }>, scope: CaptureScope, slot: LumoType): Comput {
    const carried = expression.carried?.map((value): Value => value.kind === "reference" ? { kind: "name", loc: value.loc, name: this.name(value.binding) } : fail(value.loc, "internal error: a carried place is not a name"));
    const supplied = suppliedBlock(expression, { ...carried === undefined ? {} : { carried }, effects: this.effects, runtime: scope.runtime, used: this.used, held: () => heldOutsideClosures(expression, { module: this.module, effects: this.effects }), heldInClosures: () => closureCalls(expression, this.effects), inline: (method, aborts) => this.inlineClause(method, aborts, { ...scope, ...carried === undefined ? {} : { abortCarry: carried } }) }, expression.chosen === undefined ? undefined : lowerType(slot, expression.loc, { captures: this.captures(expression, scope) }));
    return supplied.wrap(this.statements(expression.statements, expression, { scope: { ...scope, runtime: supplied.runtime, held: heldHandlers(expression, supplied.runtime, scope.held) }, slot }));
  }
  // A call whose requirements impls meet runs inside the with that builds them, and passes each by its variable.
  private call(expression: Extract<Expression, { readonly kind: "call" }>, outer: CaptureScope): Comput {
    const supplied = suppliedCall(expression, { effects: this.effects, runtime: outer.runtime, used: this.used, held: () => heldOutsideClosures(expression, { module: this.module, effects: this.effects }) }, lowerType(expression.type, expression.loc, { captures: this.captures(expression, outer) }));
    const scope = { ...outer, runtime: supplied.runtime };
    return supplied.wrap(this.plainCall(expression, scope));
  }
  private plainCall(expression: Extract<Expression, { readonly kind: "call" }>, scope: CaptureScope): Comput {
    if (expression.callee.kind === "reference" && expression.callee.binding.kind === "operation") { const { binding, loc } = expression.callee; return this.arguments(expression.arguments, expression.arguments.map((_arg, index) => index), { scope, next: (args) => ({ kind: "perform", loc: expression.loc, ...performTarget(binding, expression.typeArguments, { loc, runtime: scope.runtime }), tag: binding.name, arguments: args }) }); }
    const signature = expression.callee.type.kind === "box" ? expression.callee.type.type : expression.callee.type;
    if (signature.kind !== "function") { return fail(expression.loc, "call requires a function"); }
    const values = callValues(signature, expression.arguments, { fresh: (name) => freshName(name, this.used), captures: (value, bound) => this.captures(value, { ...scope, captures: new Map([...scope.captures, ...bound]) }) });
    const typeArguments = expression.typeArguments.map((type, index) => lowerType(type, expression.loc, { captures: values.typeCaptures.get(signature.typeParameters[index]) }));
    const local = { ...scope, captures: new Map([...scope.captures, ...values.bound]) };
    return this.value(expression.callee, scope, { next: (callee) => this.arguments(values.args, values.args.map((_arg, index) => index), { scope: local, next: (args) => ({
      kind: "call", loc: expression.loc, callee: expression.callee.type.kind === "function" && callee.kind === "name" ? callee : { kind: "force", loc: expression.callee.loc, value: callee }, typeArguments, capabilityArguments: this.callCapabilities(expression, scope), arguments: args,
    }) }) });
  }
  private callCapabilities(expression: Extract<Expression, { readonly kind: "call" }>, scope: CaptureScope): Extract<Comput, { readonly kind: "call" }>["capabilityArguments"] {
    const { callee } = expression; if (callee.kind === "reference" && this.imported.has(callee.binding)) { return importedCapabilities(instantiated(expression, this.imported.get(callee.binding) ?? []), scope.runtime, expression.loc); }
    const fn = callee.kind === "reference" ? this.module.functions.find((candidate) => candidate.binding === callee.binding) : undefined;
    const required = fn === undefined ? runtimeEffects(expression.loc) : calleeEffects(expression, this.effects);
    if (callee.type.kind === "box") { return []; }
    // The callee names a captured requirement by its own instance, `PartialOrd[T]`, before the call's type arguments fill it.
    const names = capturedNames(fn, { module: this.module, effects: this.effects });
    // A closure passes on what it captured, as Alloc, which keeps its variable's name.
    return required.flatMap((effect, index) => names[index] !== undefined || scope.runtime?.get(runtimeKey(effect)) !== describeCapability(effect) || scope.boxed === true ? [{ loc: expression.loc, name: names[index] ?? describeCapability(effect), capability: scope.runtime?.get(runtimeKey(effect)) ?? describeCapability(effect) }] : []);
  }
  private addition(expression: Extract<Expression, { readonly kind: "add" }>, scope: CaptureScope): Comput {
    const type = lowerType(expression.type, expression.loc);
    const operation = (left: Value, right: Value): Comput => {
      const add: EffectReference = { kind: "capability", loc: expression.loc, capability: arithmeticCapabilities[expression.operator].capability, args: [type, type, type] };
      const addName = scope.runtime?.get(runtimeKey(add));
      const trapName = scope.runtime?.get("Trap");
      return { kind: "perform", loc: expression.loc, ...(addName === undefined || addName === describeCapability(add) ? { capability: add.capability, args: add.args } : { capability: addName }), tag: arithmeticCapabilities[expression.operator].operation, ...(trapName === undefined || trapName === "Trap" ? {} : { capabilityArguments: [{ loc: expression.loc, name: "Trap", capability: trapName }] }), arguments: [left, right] };
    };
    return this.value(expression.left, scope, { next: (left) => this.value(expression.right, scope, { next: (right) => operation(left, right) }) });
  }
  private computation(expression: Expression, scope: CaptureScope, slot: LumoType = expression.type): Comput {
    if (expression.kind === "block") { return this.block(expression, scope, slot); }
    if (expression.kind === "call") { return this.call(expression, scope); }
    if (expression.kind === "match") { return this.match(expression, scope, slot); }
    // `abort v` hands v to what abortStep makes of it: an abort to the with, or a raise of core's Abort.
    if (expression.kind === "add" || expression.kind === "abort") { return expression.kind === "add" ? this.addition(expression, scope) : this.value(expression.value, scope, { next: abortStep(expression, { runtime: scope.runtime, carried: scope.abortCarry }), slot: expression.value.type }); }
    return this.value(expression, scope, { next: (value) => ({ kind: "return", loc: expression.loc, value }), slot });
  }
};
export { BodyLowering };
