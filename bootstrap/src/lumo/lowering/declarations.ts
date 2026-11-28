import type { Argument, Binding, ElaboratedFunction, ElaboratedModule, Expression, Pattern as LumoPattern, Statement } from "#src/lumo/typing/elaborated.ts";
import { CaptureAnalysis, containsBox, patternBindings } from "#src/lumo/lowering/captures.ts";
import type { Comput, MatchCase, NameValue, Pattern, Program, Type, Value } from "#src/syntax.ts";
import { fail, unreachable } from "#src/diagnostic.ts";
import { isRecursive, lowerEnum, lowerType } from "#src/lumo/lowering/signatures.ts";
import type { Type as LumoType } from "#src/lumo/typing/types.ts";
import { substitute } from "#src/lumo/typing/types.ts";
import { variantTag } from "#src/lumo/lowering/tags.ts";

type FunctionSource = Pick<ElaboratedFunction, "signature" | "parameters" | "body" | "loc">;
interface CaptureScope {
  readonly captures: Readonly<ReadonlyMap<Binding, readonly string[]>>;
  readonly typeNames: readonly string[];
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
interface MatchSubject {
  readonly value: NameValue;
  readonly type: LumoType;
  readonly captures: readonly string[];
}
interface MatchRow {
  readonly loc: Expression["loc"];
  readonly patterns: readonly LumoPattern[];
  readonly body: Expression;
  readonly bindings: readonly (readonly [Binding, MatchSubject])[];
}
const needsDecision = (pattern: LumoPattern): boolean => pattern.kind === "variant" && pattern.fields.some((field) => field.kind === "variant" && (field.type.kind === "enum" && (field.type.definition.variants.length > 1 || isRecursive(field.type.definition)) || needsDecision(field)));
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
  private readonly names = new Map<Binding, string>();
  private readonly used: Set<string>;
  public constructor(module: ElaboratedModule, moduleName: string, analysis: Readonly<InstanceType<typeof CaptureAnalysis>>) {
    this.module = module;
    this.moduleName = moduleName;
    this.analysis = analysis;
    this.used = new Set(["_", ...module.functions.map((fn) => fn.binding.name)]);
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
    const parameters = source.parameters.map((parameter) => ({ loc: parameter.loc, name: this.name(parameter), type: lowerType(parameter.type, parameter.loc, { captures: scope.captures.get(parameter) }) }));
    const result: Type = { kind: "return", loc: source.body.loc, value: lowerType(source.signature.result, source.body.loc, { captures: this.captures(source.body, scope) }) };
    return { kind: "function", loc: source.loc, aborts: false, effects: [], typeParameters: [...source.signature.typeParameters, ...captured], parameters, result, body: this.computation(source.body, scope, source.signature.result) };
  }
  private variant(expression: Extract<Expression, { readonly kind: "variant" }>, scope: CaptureScope, insertion: ValueInsertion): Comput {
    const definition = this.module.enums.find((candidate) => candidate.variants.includes(expression.variant));
    if (definition === undefined) { return fail(expression.loc, "variant has no enum declaration"); }
    const captures = this.variantCaptures(expression, scope, insertion.captures);
    const tag: Value = { kind: "tag", loc: expression.loc, value: variantTag(this.moduleName, definition.name, expression.variant.name) };
    return this.arguments(expression.fields, expression.fieldEvaluationOrder, { scope, captures: isRecursive(definition) ? captures : undefined, next: (fields) => {
      const value: Value = fields.length === 0 ? tag : { kind: "tuple", loc: expression.loc, items: [tag, ...fields] };
      return insertion.next(isRecursive(definition) ? { kind: "assertValue", loc: expression.loc, value: { kind: "roll", loc: expression.loc, value }, type: lowerType(expression.type, expression.loc, { captures }) } : value);
    } });
  }
  private variantCaptures(expression: Extract<Expression, { readonly kind: "variant" }>, scope: CaptureScope, expected?: readonly string[]): readonly string[] {
    const captures = expected ?? this.captures(expression, scope);
    const mismatched = expression.fields.some((field) => {
      if (!containsBox(field.slotType) || field.expression.kind === "variant") { return false; }
      const own = this.captures(field.expression, scope);
      return own.length !== captures.length || own.some((capture) => !captures.includes(capture));
    });
    if (expression.type.kind === "enum" && isRecursive(expression.type.definition) && mismatched) { return fail(expression.loc, "building a recursive enum value from fields with different capture sets is not yet supported"); }
    return captures;
  }
  private reference(expression: Extract<Expression, { readonly kind: "reference" }>, slot: LumoType): Value {
    const value: Value = { kind: "name", loc: expression.loc, name: this.name(expression.binding) };
    return expression.mode === "computation" && slot.kind === "box" ? { kind: "thunk", loc: expression.loc, body: { kind: "force", loc: expression.loc, value } } : value;
  }
  private closure(expression: Extract<Expression, { readonly kind: "closure" }>, scope: CaptureScope): Value {
    if (expression.parameters.some((parameter) => containsBox(parameter.type)) || containsBox(expression.signature.result)) { return fail(expression.loc, "closures with box-containing parameters or results are not yet supported"); }
    return { kind: "thunk", loc: expression.loc, body: this.function(expression, scope) };
  }
  private value(expression: Expression, scope: CaptureScope, insertion: ValueInsertion): Comput {
    const { next, slot = expression.type } = insertion;
    switch (expression.kind) {
      case "reference": { return next(this.reference(expression, slot)); }
      case "unit": { return next({ kind: "tuple", loc: expression.loc, items: [] }); }
      case "variant": { return this.variant(expression, scope, insertion); }
      case "closure": { return next(this.closure(expression, scope)); }
      case "integer": case "add": { return fail(expression.loc, `${expression.kind} is not yet supported in a lowered value slot`); }
      case "call": case "block": case "match": {
        const name = freshName("t", this.used);
        return { kind: "let", loc: expression.loc, name, value: this.computation(expression, scope, slot), body: next({ kind: "name", loc: expression.loc, name }) };
      }
      default: { return unreachable(expression); }
    }
  }
  private arguments(args: readonly Argument[], order: readonly number[], context: { readonly scope: CaptureScope; readonly next: (values: readonly Value[]) => Comput; readonly captures?: readonly string[]; readonly values?: Readonly<ReadonlyMap<number, Value>> }): Comput {
    const { scope, next, values = new Map<number, Value>() } = context;
    const index = order.at(0);
    if (index === undefined) { return next(args.map((_argument, position) => values.get(position) ?? fail(args[position].expression.loc, "missing lowered argument"))); }
    const argument = args[index];
    return this.value(argument.expression, scope, { next: (value) => this.arguments(args, order.slice(1), { ...context, values: new Map([...values, [index, value]]) }), slot: argument.slotType, captures: containsBox(argument.slotType) ? context.captures : undefined });
  }
  private pattern(source: LumoPattern): Pattern {
    switch (source.kind) {
      case "wildcard": { return { kind: "capturePattern", loc: source.loc, name: freshName("_", this.used) }; }
      case "binding": { return { kind: "capturePattern", loc: source.loc, name: this.name(source.binding) }; }
      case "variant": {
        if (source.type.kind !== "enum") { return fail(source.loc, "variant pattern requires an enum"); }
        const tag: Pattern = { kind: "tagPattern", loc: source.loc, value: variantTag(this.moduleName, source.type.definition.name, source.variant.name) };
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
  private static specialize(rows: readonly MatchRow[], column: number, selection: { readonly variant: Extract<LumoPattern, { readonly kind: "variant" }>["variant"]; readonly fields: readonly MatchSubject[]; readonly subject: MatchSubject }): readonly MatchRow[] {
    return rows.flatMap((row) => {
      const pattern = row.patterns[column];
      if (pattern.kind === "variant" && pattern.variant !== selection.variant) { return []; }
      const fields: readonly LumoPattern[] = pattern.kind === "variant" ? pattern.fields : selection.fields.map((field) => ({ kind: "wildcard", loc: pattern.loc, type: field.type }));
      return [{ ...row, patterns: [...row.patterns.slice(0, column), ...fields, ...row.patterns.slice(column + 1)], bindings: pattern.kind === "binding" ? [...row.bindings, [pattern.binding, selection.subject] satisfies readonly [Binding, MatchSubject]] : row.bindings }];
    });
  }
  private matrix(rows: readonly MatchRow[], subjects: readonly MatchSubject[], context: BodySlot & Pick<Expression, "loc">): Comput {
    const row = rows.at(0);
    if (row === undefined) { return fail(subjects[0].value.loc, "non-exhaustive lowered match"); }
    const column = row.patterns.findIndex((pattern) => pattern.kind === "variant");
    if (column === -1) { return this.matrixLeaf(row, subjects, context); }
    const subject = subjects[column];
    if (subject.type.kind !== "enum") { return fail(subject.value.loc, "variant pattern requires an enum"); }
    return this.matrixEnum(rows, subjects, { ...context, column, subject: { ...subject, type: subject.type } });
  }
  private matrixEnum(rows: readonly MatchRow[], subjects: readonly MatchSubject[], context: BodySlot & { readonly loc: Expression["loc"]; readonly column: number; readonly subject: MatchSubject & { readonly type: Extract<LumoType, { readonly kind: "enum" }> } }): Comput {
    const { subject, column } = context;
    const replacements = new Map(subject.type.definition.typeParameters.map((parameter, index) => [parameter, subject.type.arguments[index]]));
    return this.unroll(subject.value, subject.type, (value) => {
      const cases = subject.type.definition.variants.map((variant) => {
      const fields = variant.fields.map((field): MatchSubject => ({ value: { kind: "name", loc: rows[0].patterns[column].loc, name: freshName("p", this.used) }, type: substitute(field.type, replacements), captures: subject.captures }));
      const tag: Pattern = { kind: "tagPattern", loc: rows[0].patterns[column].loc, value: variantTag(this.moduleName, subject.type.definition.name, variant.name) };
      const pattern: Pattern = fields.length === 0 ? tag : { kind: "tuplePattern", loc: rows[0].patterns[column].loc, items: [tag, ...fields.map((field): Pattern => ({ kind: "capturePattern", loc: field.value.loc, name: field.value.name }))] };
      return { loc: rows[0].loc, pattern, body: this.matrix(BodyLowering.specialize(rows, column, { variant, fields, subject }), [...subjects.slice(0, column), ...fields, ...subjects.slice(column + 1)], { ...context, loc: rows[0].patterns[column].loc }) };
    });
      return { kind: "match", loc: context.loc, value, cases };
    });
  }
  private matchValue(expression: Extract<Expression, { readonly kind: "match" }>, context: BodySlot & { readonly value: Value }): Comput {
    const { scope, value } = context;
    if (value.kind !== "name") {
      const temporary = freshName("t", this.used);
      return { kind: "let", loc: expression.subject.loc, name: temporary, value: { kind: "return", loc: expression.subject.loc, value }, body: this.matchValue(expression, { ...context, value: { kind: "name", loc: expression.subject.loc, name: temporary } }) };
    }
    if (expression.arms.some((arm) => needsDecision(arm.pattern))) {
      return this.matrix(expression.arms.map((arm) => ({ loc: arm.loc, patterns: [arm.pattern], body: arm.body, bindings: [] })), [{ value, type: expression.subject.type, captures: this.captures(expression.subject, scope) }], { ...context, loc: expression.loc });
    }
    return this.unroll(value, expression.subject.type, (raw) => ({ kind: "match", loc: expression.loc, value: raw, cases: expression.arms.map((arm) => this.matchCase(arm, { ...context, subject: value, captures: this.captures(expression.subject, scope) })) }));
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
    return containsBox(context.slot) && captures.some((capture) => !own.includes(capture)) ? this.pinResult(body, lowerType(context.slot, expression.loc, { captures })) : body;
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
  private unroll(value: NameValue, type: LumoType, next: (raw: NameValue) => Comput): Comput {
    if (type.kind !== "enum" || !isRecursive(type.definition)) { return next(value); }
    const name = freshName("raw", this.used);
    return { kind: "let", loc: value.loc, name, value: { kind: "return", loc: value.loc, value: { kind: "unroll", loc: value.loc, value } }, body: next({ kind: "name", loc: value.loc, name }) };
  }
  private match(expression: Extract<Expression, { readonly kind: "match" }>, scope: CaptureScope, slot: LumoType): Comput {
    return this.value(expression.subject, scope, { next: (value) => this.matchValue(expression, { scope, slot, value, resultCaptures: this.captures(expression, scope) }) });
  }
  private statements(statements: readonly Statement[], block: Pick<Extract<Expression, { readonly kind: "block" }>, "result" | "loc">, context: BodySlot): Comput {
    const { scope, slot } = context;
    const first = statements.at(0);
    if (first === undefined) { return block.result === undefined ? { kind: "return", loc: block.loc, value: { kind: "tuple", loc: block.loc, items: [] } } : this.computation(block.result, scope, slot); }
    if (first.kind === "expressionStatement") { return { kind: "let", loc: first.loc, name: "_", value: this.computation(first.expression, scope), body: this.statements(statements.slice(1), block, { scope, slot }) }; }
    const value = this.computation(first.value, scope, first.binding.type);
    const name = this.name(first.binding);
    const local = { ...scope, captures: new Map([...scope.captures, [first.binding, this.captures(first.value, scope)]]) };
    return { kind: "let", loc: first.loc, name, value, body: this.statements(statements.slice(1), block, { scope: local, slot }) };
  }
  private call(expression: Extract<Expression, { readonly kind: "call" }>, scope: CaptureScope): Comput {
    const signature = expression.callee.type.kind === "box" ? expression.callee.type.type : expression.callee.type;
    if (signature.kind !== "function") { return fail(expression.loc, "call requires a function"); }
    const typeArguments = expression.typeArguments.map((type, index) => {
      const parameter = signature.typeParameters[index];
      const captures = distinct(expression.arguments.flatMap((argument, argumentIndex) => signature.parameters[argumentIndex] === parameter ? this.captures(argument.expression, scope) : []));
      return lowerType(type, expression.loc, { captures });
    });
    return this.value(expression.callee, scope, { next: (callee) => this.arguments(expression.arguments, expression.arguments.map((_arg, index) => index), { scope, next: (args) => ({
      kind: "call", loc: expression.loc, callee: expression.callee.type.kind === "function" && callee.kind === "name" ? callee : { kind: "force", loc: expression.callee.loc, value: callee }, typeArguments, capabilityArguments: [], arguments: args,
    }) }) });
  }
  private computation(expression: Expression, scope: CaptureScope, slot: LumoType = expression.type): Comput {
    if (expression.kind === "block") { return this.statements(expression.statements, expression, { scope, slot }); }
    if (expression.kind === "call") { return this.call(expression, scope); }
    if (expression.kind === "match") { return this.match(expression, scope, slot); }
    return this.value(expression, scope, { next: (value) => ({ kind: "return", loc: expression.loc, value }), slot });
  }
};

export const lowerModule = (module: ElaboratedModule, moduleName: string): Program => {
  const analysis = new CaptureAnalysis(module.functions);
  const typeNames = module.enums.flatMap((item) => [item.name, ...item.typeParameters.map((parameter) => parameter.name)]);
  return { declarations: [...module.enums.map((definition) => ({ kind: "typeDeclaration", loc: definition.loc, name: definition.name, parameters: definition.typeParameters, body: lowerEnum(definition, moduleName, typeNames) } satisfies Program["declarations"][number])), ...module.functions.map((fn) => ({ ...new BodyLowering(module, moduleName, analysis).function(fn, { captures: new Map(), typeNames: [] }), kind: "functionDeclaration", name: fn.binding.name } satisfies Program["declarations"][number]))] };
};
