import type { Argument, Binding, ElaboratedModule, Expression, Pattern as LumoPattern, Statement } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityArgument, Capture, Comput, EffectReference, MatchCase, NameValue, Pattern, Type, Value } from "#src/syntax.ts";
import type { CaptureScope, FunctionContext, FunctionSource } from "#src/lumo/lowering/function-captures.ts";
import type { InlineMethod, Type as LumoType } from "#src/lumo/typing/types.ts";
import { MatchMatrix, needsDecision, tuplePattern, unroll } from "#src/lumo/lowering/tuple-matching.ts";
import type { MatchRow, MatchSubject } from "#src/lumo/lowering/tuple-matching.ts";
import { abortStep, directCapabilities, directMethod, heldHandlers, performCapabilities, performTarget, suppliedBlock, suppliedCall } from "#src/lumo/lowering/resolutions.ts";
import { callValues, passedToParameter, patternBindings } from "#src/lumo/lowering/captures.ts";
import { enumName, enumTag, lowerType } from "#src/lumo/lowering/signatures.ts";
import { fail, unreachable } from "#src/diagnostic.ts";
import { FunctionCaptures } from "#src/lumo/lowering/function-captures.ts";
import { closureCalls } from "#src/lumo/lowering/integers.ts";
import { modeOf } from "#src/lumo/typing/types.ts";

interface ValueInsertion {
  readonly next: (value: Value) => Comput;
  readonly slot?: LumoType;
  readonly captures?: readonly Capture[];
}
interface BodySlot {
  readonly scope: CaptureScope;
  readonly slot: LumoType;
  readonly resultCaptures?: readonly Capture[];
}
const freshName = (name: string, used: Readonly<Set<string>>): string => {
  const candidate = used.has(name) ? freshName(`${name}$`, used) : name;
  used.add(candidate);
  return candidate;
};
// A capture variable, c or c with the first number that makes it unused. Printed LTIR keeps it, and LTIR identifiers are
// Letters, digits and `_`, so it takes no `$` as freshName's names do.
const freshCapture = (used: Readonly<Set<string>>, index = 0): string => {
  const candidate = index === 0 ? "c" : `c${index}`;
  if (used.has(candidate)) { return freshCapture(used, index + 1); }
  used.add(candidate);
  return candidate;
};
const BodyLowering = class {
  private readonly module: ElaboratedModule;
  private readonly moduleName: string;
  private readonly effects: ReadonlyMap<Binding, readonly EffectReference[]>;
  private readonly cells: FunctionContext["cells"];
  private readonly functions: InstanceType<typeof FunctionCaptures>;
  private readonly names = new Map<Binding, string>();
  private readonly used: Set<string>;
  private readonly aborting: Readonly<ReadonlySet<string>>;
  public constructor(module: ElaboratedModule, moduleName: string, options: Omit<FunctionContext, "used">) {
    this.module = module;
    this.moduleName = moduleName;
    this.effects = options.summaries.required;
    this.cells = options.cells;
    this.aborting = options.aborting;
    this.used = new Set(["_", ...module.functions.map((fn) => fn.binding.name), ...module.imported.map((binding) => binding.name)]);
    this.functions = new FunctionCaptures({ ...options, used: this.used });
  }
  private name(binding: Binding): string {
    if (binding.kind === "function") { return binding.name; }
    const existing = this.names.get(binding);
    if (existing !== undefined) { return existing; }
    const name = freshName(binding.name, this.used);
    this.names.set(binding, name);
    return name;
  }
  public function(source: FunctionSource, outer: CaptureScope): Extract<Comput, { readonly kind: "function" }> {
    if (source.signature.effects.some((effect) => effect.kind !== "capability")) { return fail(source.loc, "effect lowering is not yet supported"); }
    const runtime = this.functions.runtime(source, outer);
    const scope = { ...runtime.scope, captures: new Map(runtime.scope.captures) };
    const usedCaptures = new Set([...this.module.enums.map((definition) => enumName(definition)), ...scope.typeNames, ...[...outer.captures.values()].flat().flatMap((capture) => capture.kind === "variable" ? [capture.name] : [])]);
    // A closure's box parameters take the captures the fn parameter it is passed to gives them; others take a capture variable.
    const captured = source.parameters.filter((parameter) => this.cells.holdsCell(parameter.type) && !outer.captures.has(parameter)).map((parameter) => {
      const name = freshCapture(usedCaptures);
      scope.captures.set(parameter, [{ kind: "variable", name, loc: parameter.loc }]);
      return { name, kindAnnotation: "capture", loc: parameter.loc };
    });
    const parameters = source.parameters.map((parameter) => ({ loc: parameter.loc, name: this.name(parameter), type: lowerType(parameter.type, parameter.loc, { captures: scope.captures.get(parameter), cells: this.cells }) }));
    const result: Type = { kind: "return", loc: source.body.loc, value: lowerType(source.signature.result, source.body.loc, { captures: this.functions.captures(source.body, scope), cells: this.cells }) };
    return { kind: "function", loc: source.loc, aborts: runtime.aborts, effects: runtime.effects, typeParameters: [...source.signature.typeParameters, ...captured], parameters, result, body: this.computation(source.body, scope, source.signature.result) };
  }
  private tuple(expression: Extract<Expression, { readonly kind: "tuple" }>, scope: CaptureScope, insertion: ValueInsertion): Comput {
    return this.arguments(expression.fields, expression.fields.map((_field, index) => index), { scope, captures: insertion.captures, next: (items) => insertion.next({ kind: "assertValue", loc: expression.loc, value: { kind: "tuple", loc: expression.loc, items }, type: lowerType(expression.type, expression.loc, { captures: insertion.captures ?? this.functions.captures(expression, scope), cells: this.cells }) }) });
  }
  private variant(expression: Extract<Expression, { readonly kind: "variant" }>, scope: CaptureScope, insertion: ValueInsertion): Comput {
    const definition = expression.type.kind === "enum" ? expression.type.definition : undefined;
    if (definition === undefined) { return fail(expression.loc, "variant has no enum declaration"); }
    // A recursive variant captures what its fields hold and the Alloc it is built from; each field widens to that set.
    const captures = insertion.captures ?? this.functions.captures(expression, scope);
    const tag: Value = { kind: "tag", loc: expression.loc, value: enumTag(definition, expression.variant.name, this.moduleName) };
    return this.arguments(expression.fields, expression.fieldEvaluationOrder, { scope, captures: this.cells.isRecursive(definition) ? captures : undefined, next: (fields) => {
      const value: Value = fields.length === 0 ? tag : { kind: "tuple", loc: expression.loc, items: [tag, ...fields] };
      return insertion.next(this.cells.isRecursive(definition) ? { kind: "assertValue", loc: expression.loc, value: { kind: "roll", loc: expression.loc, value }, type: lowerType(expression.type, expression.loc, { captures, cells: this.cells }) } : value);
    } });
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
    if (!passedToParameter(expression) && (expression.parameters.some((parameter) => this.cells.holdsCell(parameter.type)) || this.cells.containsCell(expression.signature.result))) { return fail(expression.loc, "closures with box-containing parameters or results are not yet supported"); }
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
      case "integer": case "string": { return insertion.next({ kind: "assertValue", loc: expression.loc, value: { kind: "tag", loc: expression.loc, value: expression.kind === "string" ? expression.value : BigInt(expression.text.replace(/[ui](?:[1-9][0-9]*|size)$/u, "").replaceAll("_", "")).toString() }, type: lowerType(expression.type, expression.loc) }); }
      case "abort":
      case "call": case "block": case "match": {
        const name = freshName("t", this.used);
        return { kind: "let", loc: expression.loc, name, value: this.settled(expression, scope, insertion.slot ?? expression.type), body: insertion.next({ kind: "name", loc: expression.loc, name }) };
      }
      default: { return unreachable(expression); }
    }
  }
  private arguments(args: readonly Argument[], order: readonly number[], context: { readonly scope: CaptureScope; readonly next: (values: readonly Value[]) => Comput; readonly captures?: readonly Capture[]; readonly values?: Readonly<ReadonlyMap<number, Value>> }): Comput {
    const { scope, next, values = new Map<number, Value>() } = context;
    const index = order.at(0);
    if (index === undefined) { return next(args.map((_argument, position) => values.get(position) ?? fail(args[position].expression.loc, "missing lowered argument"))); }
    const argument = args[index];
    return this.value(argument.expression, scope, { next: (value) => this.arguments(args, order.slice(1), { ...context, values: new Map([...values, [index, value]]) }), slot: argument.slotType, captures: this.cells.containsCell(argument.slotType) ? context.captures : undefined });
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
    const scope = { ...context.scope, captures: new Map([...context.scope.captures, ...bindings.map(([binding, subject]): [Binding, readonly Capture[]] => [binding, subject.captures])]) };
    return this.armBody(row.body, { ...context, scope });
  }
  private matchValue(expression: Extract<Expression, { readonly kind: "match" }>, context: BodySlot & { readonly value: Value }): Comput {
    const { scope, value } = context;
    if (value.kind !== "name") {
      const temporary = freshName("t", this.used);
      return { kind: "let", loc: expression.subject.loc, name: temporary, value: { kind: "return", loc: expression.subject.loc, value }, body: this.matchValue(expression, { ...context, value: { kind: "name", loc: expression.subject.loc, name: temporary } }) };
    }
    if (expression.arms.some((arm) => needsDecision(arm.pattern, this.cells))) {
      const matrix = new MatchMatrix({ cells: this.cells, fresh: (name): string => freshName(name, this.used), tag: (definition, variant): string => enumTag(definition, variant, this.moduleName), leaf: (row, subjects): Comput => this.matrixLeaf(row, subjects, context) });
      return matrix.matrix(expression.arms.map((arm) => ({ loc: arm.loc, patterns: [arm.pattern], body: arm.body, bindings: [] })), [{ value, type: expression.subject.type, captures: this.functions.captures(expression.subject, scope) }], expression.loc);
    }
    return unroll(value, expression.subject.type, { fresh: () => freshName("raw", this.used), cells: this.cells, next: (raw) => ({ kind: "match", loc: expression.loc, value: raw, cases: expression.arms.map((arm) => this.matchCase(arm, { ...context, subject: value, captures: this.functions.captures(expression.subject, scope) })) }) });
  }
  private matchCase(arm: Extract<Expression, { readonly kind: "match" }>["arms"][number], context: BodySlot & { readonly subject: NameValue; readonly captures: readonly Capture[] }): MatchCase {
    const pattern = this.pattern(arm.pattern);
    if (arm.pattern.kind === "binding" && arm.pattern.type.kind === "enum" && this.cells.isRecursive(arm.pattern.type.definition)) { this.names.set(arm.pattern.binding, context.subject.name); }
    const scope = { ...context.scope, captures: new Map([...context.scope.captures, ...patternBindings(arm.pattern).map((binding): [Binding, readonly Capture[]] => [binding, context.captures])]) };
    return { loc: arm.loc, pattern, body: this.armBody(arm.body, { ...context, scope }) };
  }
  private armBody(expression: Expression, context: BodySlot): Comput {
    const body = this.computation(expression, context.scope, context.slot);
    const captures = context.resultCaptures ?? this.functions.captures(expression, context.scope);
    return this.cells.containsCell(context.slot) && context.resultCaptures !== undefined && this.functions.holdsBeyond(expression, context.scope, context.resultCaptures) ? this.pinResult(body, lowerType(context.slot, expression.loc, { captures, cells: this.cells })) : body;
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
  private settled(expression: Expression, scope: CaptureScope, type: LumoType): Comput { const value = this.computation(expression, scope, type); return type.kind === "enum" && !this.cells.containsCell(type) ? this.pinResult(value, lowerType(type, expression.loc)) : value; }
  private match(expression: Extract<Expression, { readonly kind: "match" }>, scope: CaptureScope, slot: LumoType): Comput {
    return this.value(expression.subject, scope, { next: (value) => this.matchValue(expression, { scope, slot, value: tuplePattern(expression.arms.map((arm) => arm.pattern)) ? { kind: "assertValue", loc: value.loc, value, type: lowerType(expression.subject.type, value.loc, { captures: this.functions.captures(expression.subject, scope), cells: this.cells }) } : value, resultCaptures: this.functions.captures(expression, scope) }) });
  }
  private statements(statements: readonly Statement[], block: Pick<Extract<Expression, { readonly kind: "block" }>, "result" | "loc">, context: BodySlot): Comput {
    const { scope, slot } = context;
    const first = statements.at(0);
    if (first === undefined) { return block.result === undefined ? { kind: "return", loc: block.loc, value: { kind: "tuple", loc: block.loc, items: [] } } : this.computation(block.result, scope, slot); }
    if (first.kind === "expressionStatement") { return { kind: "let", loc: first.loc, name: "_", value: this.computation(first.expression, scope), body: this.statements(statements.slice(1), block, { scope, slot }) }; }
    const value = this.settled(first.value, scope, first.binding.type);
    const name = this.name(first.binding);
    const local = { ...scope, captures: new Map([...scope.captures, [first.binding, this.functions.captures(first.value, scope)]]) };
    return { kind: "let", loc: first.loc, name, value, body: this.statements(statements.slice(1), block, { scope: local, slot }) };
  }
  // A fn of an impl written in a with is the with's clause, lowered where the with is; its abort goes to that with. Its
  // Function is fn! when its operation is and it may abort: it is written fn!, or it requires a cap with an fn! operation.
  private inlineClause(method: InlineMethod, aborts: boolean, scope: CaptureScope): Comput {
    const lowered = this.function({ signature: method.signature, parameters: method.parameters, body: method.body, loc: method.loc }, { ...scope, clause: true });
    return { ...lowered, aborts: aborts && (method.aborts || lowered.aborts) };
  }
  // A block whose withs chose impls runs inside the handlers they build; a with's block that changes places gives their
  // Values from before it to an abort of an impl written in the with.
  private block(expression: Extract<Expression, { readonly kind: "block" }>, scope: CaptureScope, slot: LumoType): Comput {
    const carried = expression.carried?.map((value): Value => value.kind === "reference" ? { kind: "name", loc: value.loc, name: this.name(value.binding) } : fail(value.loc, "internal error: a carried place is not a name"));
    const supplied = suppliedBlock(expression, { ...carried === undefined ? {} : { carried }, effects: this.effects, aborting: this.aborting, runtime: scope.runtime, used: this.used, held: () => this.functions.heldOutsideClosures(expression), heldInClosures: () => closureCalls(expression, { effects: this.effects, cells: this.cells }), inline: (method, aborts) => this.inlineClause(method, aborts, { ...scope, ...carried === undefined ? {} : { abortCarry: carried } }) }, expression.chosen === undefined ? undefined : lowerType(slot, expression.loc, { captures: this.functions.captures(expression, scope), cells: this.cells }));
    return supplied.wrap(this.statements(expression.statements, expression, { scope: { ...scope, runtime: supplied.runtime, held: heldHandlers(expression, supplied.runtime, scope.held) }, slot }));
  }
  // A call whose requirements impls meet runs inside the with that builds them, and passes each by its variable.
  private call(expression: Extract<Expression, { readonly kind: "call" }>, outer: CaptureScope): Comput {
    const method = directMethod(expression);
    if (method !== undefined) {
      const callee = { ...expression.callee, kind: "reference", binding: method.binding, type: method.binding.type } as const;
      return this.plainCall({ ...expression, callee, typeArguments: method.typeArguments, instances: [] }, outer, directCapabilities(method, { effects: this.effects, runtime: outer.runtime, loc: expression.loc }));
    }
    const supplied = suppliedCall(expression, { effects: this.effects, aborting: this.aborting, runtime: outer.runtime, used: this.used, held: () => this.functions.heldOutsideClosures(expression) }, lowerType(expression.type, expression.loc, { captures: this.functions.captures(expression, outer), cells: this.cells }));
    const scope = { ...outer, runtime: supplied.runtime };
    return supplied.wrap(this.plainCall(expression, scope));
  }
  private plainCall(expression: Extract<Expression, { readonly kind: "call" }>, scope: CaptureScope, direct?: readonly CapabilityArgument[]): Comput {
    if (expression.callee.kind === "reference" && expression.callee.binding.kind === "operation") { const { binding, loc } = expression.callee; return this.arguments(expression.arguments, expression.arguments.map((_arg, index) => index), { scope, next: (args) => ({ kind: "perform", loc: expression.loc, ...performTarget(binding, expression.typeArguments, { loc, runtime: scope.runtime }), tag: binding.name, arguments: args, capabilityArguments: performCapabilities(binding, expression.typeArguments, { loc, runtime: scope.runtime }) }) }); }
    const signature = expression.callee.type.kind === "box" ? expression.callee.type.type : expression.callee.type;
    if (signature.kind !== "function") { return fail(expression.loc, "call requires a function"); }
    const values = callValues(signature, expression.arguments, { fresh: (name) => freshName(name, this.used), cells: this.cells, captures: (value, bound) => this.functions.captures(value, { ...scope, captures: new Map([...scope.captures, ...bound]) }) });
    const typeArguments = expression.typeArguments.map((type, index) => lowerType(type, expression.loc, { captures: values.typeCaptures.get(signature.typeParameters[index]), cells: this.cells }));
    const local = { ...scope, captures: new Map([...scope.captures, ...values.bound]) };
    return this.value(expression.callee, scope, { next: (callee) => this.arguments(values.args, values.args.map((_arg, index) => index), { scope: local, next: (args) => ({
      kind: "call", loc: expression.loc, callee: expression.callee.type.kind === "function" && callee.kind === "name" ? callee : { kind: "force", loc: expression.callee.loc, value: callee }, typeArguments, capabilityArguments: direct ?? this.functions.callCapabilities(expression, scope), arguments: args,
    }) }) });
  }
  private computation(expression: Expression, scope: CaptureScope, slot: LumoType = expression.type): Comput {
    if (expression.kind === "block") { return this.block(expression, scope, slot); }
    if (expression.kind === "call") { return this.call(expression, scope); }
    if (expression.kind === "match") { return this.match(expression, scope, slot); }
    // `abort v` hands v to what abortStep makes of it: an abort to the with, or a raise of core's AbortWith.
    if (expression.kind === "abort") { return this.value(expression.value, scope, { next: abortStep(expression, { runtime: scope.runtime, carried: scope.abortCarry }), slot: expression.value.type }); }
    return this.value(expression, scope, { next: (value) => ({ kind: "return", loc: expression.loc, value }), slot });
  }
};
export { BodyLowering };
