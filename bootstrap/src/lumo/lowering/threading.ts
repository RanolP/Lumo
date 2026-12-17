import type { Argument, Binding, ElaboratedFunction, ElaboratedModule, Expression, Pattern, Place, Statement } from "#src/lumo/typing/elaborated.ts";
import type { FunctionType, Type, VariantDefinition } from "#src/lumo/typing/types.ts";
import { fail, modeOf, substitute } from "#src/lumo/typing/types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";

// What a name holds at a point of a body: its current binding, no value yet (a let parameter), or nothing a closure may read.
type Version = Binding | "unassigned" | "captured";
type Versions = Readonly<ReadonlyMap<Binding, Version>>;
type Next = (value: Expression, versions: Versions) => Expression;
type Call = Extract<Expression, { readonly kind: "call" }>;
type Match = Extract<Expression, { readonly kind: "match" }>;
type Block = Extract<Expression, { readonly kind: "block" }>;
interface Update { readonly place: Place; readonly value: Expression }
interface Passed { readonly place: NonNullable<Argument["place"]>; readonly type: Type }

// `fn next(mut self: Self): Option[Item]` becomes `fn (Self) -> (Option[Item], Self)`: the result carries each mut and let
// Parameter after it, in order, and let parameters leave the parameters.
const threaded = (signature: FunctionType): FunctionType => {
  const { modes, ...rest } = signature;
  if (modes === undefined) { return signature; }
  const passed = signature.parameters.filter((_type, index) => modes[index] !== "value");
  return { ...rest, parameters: signature.parameters.filter((_type, index) => modes[index] !== "let"), result: { kind: "tuple", elements: [signature.result, ...passed] } };
};

const reference = (binding: Binding, loc: Loc): Expression => ({ loc, type: binding.type, mode: modeOf(binding.type), kind: "reference", binding });
const unit = (loc: Loc): Expression => ({ loc, type: { kind: "unit" }, mode: modeOf({ kind: "unit" }), kind: "unit" });
const local = (name: string, type: Type, loc: Loc): Binding => ({ kind: "local", name, type, loc });
const bound = (binding: Binding): Pattern => ({ kind: "binding", loc: binding.loc, type: binding.type, binding });
const argument = (expression: Expression): Argument => ({ expression, slotType: expression.type, slotMode: modeOf(expression.type) });
const tuple = (items: readonly Expression[], loc: Loc): Expression => {
  const type: Type = { kind: "tuple", elements: items.map((item) => item.type) };
  return { loc, type, mode: modeOf(type), kind: "tuple", fields: items.map((item) => argument(item)) };
};
// `match subject { pattern => body }`, which binds the pattern's names in body.
const destructure = (subject: Expression, arm: { readonly pattern: Pattern; readonly body: Expression }): Expression => ({ loc: subject.loc, type: arm.body.type, mode: arm.body.mode, kind: "match", subject, arms: [{ loc: subject.loc, patterns: [arm.pattern], guard: undefined, body: arm.body, slotMode: "computation" }] });
// `{ let binding = value; body }`
const letIn = (binding: Binding, value: Expression, body: Expression): Expression => ({ loc: value.loc, type: body.type, mode: body.mode, kind: "block", statements: [{ kind: "let", loc: value.loc, binding, value, slotMode: "computation" }], result: body });
const atomic = (expression: Expression): boolean => ["reference", "unit", "integer", "string", "closure"].includes(expression.kind);
// A value later code reads after something else runs is held in a name first, so it is computed in source order.
const hold = (value: Expression, next: (held: Expression) => Expression): Expression => {
  if (atomic(value)) { return next(value); }
  const held = local("value", value.type, value.loc);
  return letIn(held, value, next(reference(held, value.loc)));
};

const current = (versions: Versions, binding: Binding, loc: Loc): Binding => {
  const version = versions.get(binding) ?? binding;
  if (version === "unassigned") { return fail(loc, `${binding.name} is read before it has a value`); }
  if (version === "captured") { return fail(loc, `a closure cannot capture mut or let parameter ${binding.name}`); }
  return version;
};

const children = (expression: Expression): readonly Expression[] => {
  switch (expression.kind) {
    case "tuple": case "variant": { return expression.fields.map((field) => field.expression); }
    case "call": { return [expression.callee, ...expression.arguments.map((arg) => arg.expression)]; }
    case "assign": case "abort": { return [expression.value]; }
    case "block": { return [...expression.statements.map((statement) => statement.kind === "let" ? statement.value : statement.expression), ...expression.result === undefined ? [] : [expression.result]]; }
    case "match": { return [expression.subject, ...expression.arms.flatMap((arm) => arm.guard === undefined ? [arm.body] : [arm.guard, arm.body])]; }
    case "closure": case "reference": case "integer": case "string": case "unit": { return []; }
    default: { const exhaustive: never = expression; return exhaustive; }
  }
};
const writing = new WeakMap<Expression, boolean>();
// Whether an expression assigns or passes mut or let arguments outside any closure in it.
const writes = (expression: Expression): boolean => {
  const known = writing.get(expression);
  if (known !== undefined) { return known; }
  const found = expression.kind === "assign" || (expression.kind === "call" && expression.arguments.some((arg) => arg.place !== undefined)) || children(expression).some((child) => writes(child));
  writing.set(expression, found);
  return found;
};
// The names an expression may change.
const written = (expression: Expression): readonly Binding[] => {
  const passed = expression.kind === "call" ? expression.arguments.flatMap((arg) => arg.place?.mode === "mut" ? [arg.place.binding] : []) : [];
  const own = expression.kind === "assign" ? [expression.place.binding] : passed;
  return [...new Set([...own, ...children(expression).flatMap((child) => written(child))])];
};
// The names an expression gives a whole value on every path through it.
const assigned = (expression: Expression): Readonly<ReadonlySet<Binding>> => {
  if (expression.kind === "match") {
    const arms = expression.arms.map((arm) => assigned(arm.body));
    const every = [...arms.at(0) ?? []].filter((binding) => arms.every((arm: Readonly<ReadonlySet<Binding>>) => arm.has(binding)));
    return new Set([...assigned(expression.subject), ...every]);
  }
  const own = expression.kind === "assign" && expression.place.path.length === 0 ? [expression.place.binding] : [];
  const found = new Set(own);
  for (const child of children(expression)) { for (const binding of assigned(child)) { found.add(binding); } }
  return found;
};

const patternBindings = (pattern: Pattern): readonly Binding[] => {
  if (pattern.kind === "binding") { return [pattern.binding]; }
  return "fields" in pattern ? pattern.fields.flatMap((field) => patternBindings(field)) : [];
};
// The names a block's lets or a match's patterns bind.
const ownDeclared = (expression: Expression): readonly Binding[] => {
  if (expression.kind === "block") { return expression.statements.flatMap((statement) => statement.kind === "let" ? [statement.binding] : []); }
  return expression.kind === "match" ? expression.arms.flatMap((arm) => patternBindings(arm.patterns[0])) : [];
};
// The names an expression binds itself, outside any closure in it: they hold no value before it.
const declared = (expression: Expression): Readonly<ReadonlySet<Binding>> => {
  const found = new Set(ownDeclared(expression));
  for (const child of children(expression)) { for (const binding of declared(child)) { found.add(binding); } }
  return found;
};

const mapChildren = (expression: Expression, map: (child: Expression) => Expression): Expression => {
  switch (expression.kind) {
    case "tuple": case "variant": { return { ...expression, fields: expression.fields.map((field) => ({ ...field, expression: map(field.expression) })) }; }
    case "call": { return { ...expression, callee: map(expression.callee), arguments: expression.arguments.map((arg) => ({ ...arg, expression: map(arg.expression) })) }; }
    case "assign": case "abort": { return { ...expression, value: map(expression.value) }; }
    case "block": { return { ...expression, statements: expression.statements.map((statement): Statement => statement.kind === "let" ? { ...statement, value: map(statement.value) } : { ...statement, expression: map(statement.expression) }), result: expression.result === undefined ? undefined : map(expression.result) }; }
    case "match": { return { ...expression, subject: map(expression.subject), arms: expression.arms.map((arm) => ({ ...arm, guard: arm.guard === undefined ? undefined : map(arm.guard), body: map(arm.body) })) }; }
    case "closure": case "reference": case "integer": case "string": case "unit": { return expression; }
    default: { const exhaustive: never = expression; return exhaustive; }
  }
};

// The field types of a tuple or a struct, and the struct's variant.
const fieldTypes = (type: Type, loc: Loc): { readonly variant: VariantDefinition | undefined; readonly types: readonly Type[] } => {
  if (type.kind === "tuple") { return { variant: undefined, types: type.elements }; }
  if (type.kind !== "enum") { return fail(loc, "internal error: a place's field is not in a tuple or a struct"); }
  const [variant] = type.definition.variants;
  const replacements = new Map(type.definition.typeParameters.map((parameter, position) => [parameter, type.arguments[position]]));
  return { variant, types: variant.fields.map((field) => substitute(field.type, replacements)) };
};
// The value `whole` holds once its field at `path` is `value`: each level is taken apart and built again around it.
const rebuild = (whole: Expression, path: readonly number[], value: Expression): Expression => {
  const index = path.at(0);
  if (index === undefined) { return value; }
  const { loc, type } = whole;
  const { variant, types } = fieldTypes(type, loc);
  const fields = types.map((field) => local("field", field, loc));
  const items = fields.map((field, position) => position === index ? rebuild(reference(field, loc), path.slice(1), value) : reference(field, loc));
  if (variant === undefined) { return destructure(whole, { pattern: { kind: "tuple", loc, type, fields: fields.map((field) => bound(field)) }, body: tuple(items, loc) }); }
  return destructure(whole, { pattern: { kind: "variant", loc, type, variant, fields: fields.map((field) => bound(field)) }, body: { loc, type, mode: modeOf(type), kind: "variant", variant, fields: items.map((item) => argument(item)), fieldEvaluationOrder: items.map((_item, position) => position) } });
};

// `x = v` and `t.0 = v` give the place's name a new binding.
const write = ({ place, value }: Update, versions: Versions, next: (versions: Versions) => Expression): Expression => {
  const { binding, path } = place;
  const version = local(binding.name, binding.type, value.loc);
  const whole = path.length === 0 ? value : rebuild(reference(current(versions, binding, value.loc), value.loc), path, value);
  return letIn(version, whole, next(new Map([...versions, [binding, version]])));
};
const store = (updates: readonly Update[], versions: Versions, next: (versions: Versions) => Expression): Expression => {
  const first = updates.at(0);
  return first === undefined ? next(versions) : write(first, versions, (after) => store(updates.slice(1), after, next));
};

// A call with mut or let arguments returns a tuple: its result, then each place's new value, which the places take.
const unpack = (call: Call, versions: Versions, next: Next): Expression => {
  const { loc } = call;
  const places = call.arguments.flatMap((arg): readonly Passed[] => arg.place === undefined ? [] : [{ place: arg.place, type: arg.slotType }]);
  const result = local("result", call.type, loc);
  const outs = places.map(({ place, type }: Passed) => place.mode === "let" ? place.binding : local(place.binding.name, type, loc));
  const type: Type = { kind: "tuple", elements: [call.type, ...outs.map((out) => out.type)] };
  const subject: Expression = { ...call, type, mode: modeOf(type), arguments: call.arguments.filter((arg) => arg.place?.mode !== "let").map(({ place: _place, ...arg }) => arg) };
  const updates = places.flatMap(({ place }: Passed, index): readonly Update[] => place.mode === "mut" ? [{ place, value: reference(outs[index], loc) }] : []);
  return destructure(subject, { pattern: { kind: "tuple", loc, type, fields: [result, ...outs].map((binding) => bound(binding)) }, body: store(updates, versions, (after) => next(reference(result, loc), after)) });
};

// A match that changes names known before it returns their new values with its result, and they take them after it.
const carry = (inner: Match | Block, carried: readonly Binding[], { versions, next }: { readonly versions: Versions; readonly next: Next }): Expression => {
  const { loc } = inner;
  const type: Type = { kind: "tuple", elements: [inner.type, ...carried.map((root) => root.type)] };
  const result = local("result", inner.type, loc);
  const after = carried.map((root) => local(root.name, root.type, loc));
  const changed = new Map([...versions, ...carried.map((root, index): [Binding, Version] => [root, after[index]])]);
  return destructure({ ...inner, type, mode: modeOf(type) }, { pattern: { kind: "tuple", loc, type, fields: [result, ...after].map((binding) => bound(binding)) }, body: next(reference(result, loc), changed) });
};
// The names a match carries out: those an arm may change that hold a value before it or get one on every arm. A name an
// Arm binds itself is not seen outside it.
const carriedNames = (match: Match, versions: Versions): readonly Binding[] => {
  const inside = declared({ ...match, subject: unit(match.loc) });
  const changed = [...new Set(match.arms.flatMap((arm) => written(arm.body)))].filter((root) => !inside.has(root));
  return changed.filter((root) => typeof (versions.get(root) ?? root) !== "string" || match.arms.every((arm) => assigned(arm.body).has(root)));
};
// The names a with's block carries out: those it may change, outside the names it binds itself, that hold a value
// Before it or get one on every path through it.
const blockChanged = (block: Block, versions: Versions): readonly Binding[] => {
  const inside = declared(block);
  return [...new Set(written(block))].filter((root) => !inside.has(root) && (typeof (versions.get(root) ?? root) !== "string" || assigned(block).has(root)));
};
const captured = (versions: Versions): Versions => new Map([...versions].map(([binding, version]: readonly [Binding, Version]): [Binding, Version] => [binding, binding.mode === undefined ? version : "captured"]));

// Rewrites mut and let parameters, arguments, and assignment into values: each change binds a new name, which later code reads.
const Threading = class {
  private readonly bindings = new Map<Binding, Binding>();
  public binding(binding: Binding): Binding {
    if (binding.type.kind !== "function" || binding.type.modes === undefined) { return binding; }
    const known = this.bindings.get(binding) ?? { ...binding, type: threaded(binding.type) };
    this.bindings.set(binding, known);
    return known;
  }
  public function(fn: ElaboratedFunction): ElaboratedFunction {
    const passed = fn.parameters.filter((parameter) => parameter.mode !== undefined);
    const versions = new Map<Binding, Version>(passed.map((parameter) => [parameter, parameter.mode === "let" ? "unassigned" : parameter]));
    const body = this.process(fn.body, versions, (value, after) => {
      const missing = passed.find((parameter) => after.get(parameter) === "unassigned");
      if (missing !== undefined) { return fail(missing.loc, `let parameter ${missing.name} has no value on some path to the end of the function`); }
      return passed.length === 0 ? value : tuple([value, ...passed.map((parameter) => reference(current(after, parameter, fn.loc), fn.loc))], fn.loc);
    });
    return { ...fn, binding: this.binding(fn.binding), signature: threaded(fn.signature), parameters: fn.parameters.filter((parameter) => parameter.mode !== "let"), body };
  }
  private process(expression: Expression, versions: Versions, next: Next): Expression {
    return writes(expression) ? this.write(expression, versions, next) : next(this.read(expression, versions), versions);
  }
  private write(expression: Expression, versions: Versions, next: Next): Expression {
    switch (expression.kind) {
      case "assign": { return this.process(expression.value, versions, (value, after) => write({ place: expression.place, value }, after, (stored) => next(unit(expression.loc), stored))); }
      case "call": { return this.call(expression, versions, next); }
      case "block": { return expression.chosen === undefined ? this.statements(expression.statements, expression, { versions, next }) : this.chosenBlock(expression, versions, next); }
      case "match": { return this.match(expression, versions, next); }
      // An abort writes nothing: the places keep the values they had before it.
      case "abort": { return this.process(expression.value, versions, (value, after) => next({ ...expression, value }, after)); }
      case "tuple": case "variant": { return this.fields(expression, versions, next); }
      case "closure": case "reference": case "integer": case "string": case "unit": { return next(this.read(expression, versions), versions); }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }
  private fields(expression: Extract<Expression, { readonly kind: "tuple" | "variant" }>, versions: Versions, next: Next): Expression {
    const order = expression.kind === "variant" ? expression.fieldEvaluationOrder : expression.fields.map((_field, index) => index);
    return this.sequence(order.map((index) => expression.fields[index].expression), versions, (values, after) => {
      const placed = new Map(order.map((index, position) => [index, values[position]]));
      return next({ ...expression, fields: expression.fields.map((field, index) => ({ ...field, expression: placed.get(index) ?? field.expression })) }, after);
    });
  }
  // Each expression runs in order; one whose value is used after a later one writes is held in a name.
  private sequence(expressions: readonly Expression[], versions: Versions, next: (values: readonly Expression[], versions: Versions) => Expression): Expression {
    const first = expressions.at(0);
    if (first === undefined) { return next([], versions); }
    const rest = expressions.slice(1);
    const later = rest.some((expression) => writes(expression));
    return this.process(first, versions, (value, after) => {
      const keep = (item: Expression): Expression => this.sequence(rest, after, (items, final) => next([item, ...items], final));
      return later ? hold(value, keep) : keep(value);
    });
  }
  private statements(statements: readonly Statement[], block: Extract<Expression, { readonly kind: "block" }>, { versions, next }: { readonly versions: Versions; readonly next: Next }): Expression {
    const first = statements.at(0);
    if (first === undefined) { return block.result === undefined ? next(unit(block.loc), versions) : this.process(block.result, versions, next); }
    return this.process(first.kind === "let" ? first.value : first.expression, versions, (value, after) => {
      const body = this.statements(statements.slice(1), block, { versions: after, next });
      if (first.kind === "let") { return letIn(first.binding, value, body); }
      return atomic(value) ? body : { loc: first.loc, type: body.type, mode: body.mode, kind: "block", statements: [{ kind: "expressionStatement", loc: first.loc, expression: value }], result: body };
    });
  }
  // A with's block keeps the impls it chose around it. The names it changes that hold a value before it leave it after its
  // Result, as a match's do, and an abort leaves them with the values they had before it.
  private chosenBlock(block: Block, versions: Versions, next: Next): Expression {
    const { loc } = block;
    const changed = blockChanged(block, versions);
    const aborts = block.chosen?.some(({ impl }) => impl.abort !== undefined || impl.inline?.some((method) => method.aborts) === true) === true;
    const empty = changed.find((root) => versions.get(root) === "unassigned");
    if (aborts && empty !== undefined) { return fail(loc, `let parameter ${empty.name} gets its value in the scope of an impl that may abort, which would leave it without one`); }
    const inner = this.statements(block.statements, block, { versions, next: (value, after) => changed.length === 0 ? value : tuple([value, ...changed.map((root) => reference(current(after, root, loc), loc))], loc) });
    const carried = aborts && changed.length > 0 ? { carried: changed.map((root) => reference(current(versions, root, loc), loc)) } : {};
    // Carry gives the block the type of its result and the places after it, as it does a match.
    const wrapped: Block = { ...block, statements: [], result: inner, ...carried };
    return changed.length === 0 ? next(wrapped, versions) : carry(wrapped, changed, { versions, next });
  }
  // A function with mut or let parameters is named only as a callee, where it takes its threaded type.
  private call(expression: Call, versions: Versions, next: Next): Expression {
    const { callee } = expression;
    const named = callee.kind === "reference" && callee.type.kind === "function" ? { ...callee, binding: this.binding(callee.binding), type: threaded(callee.type) } : callee;
    return this.sequence([named, ...expression.arguments.map((arg) => arg.expression)], versions, ([value, ...items], after) => {
      const call: Call = { ...expression, callee: value, arguments: expression.arguments.map((arg, index) => ({ ...arg, expression: items[index] })) };
      return call.arguments.some((arg) => arg.place !== undefined) ? unpack(call, after, next) : next(call, after);
    });
  }
  // A guard writes no place (typing/arms.ts): it reads the places as they are before the match on every path.
  private match(expression: Match, versions: Versions, next: Next): Expression {
    return this.process(expression.subject, versions, (subject, before) => {
      const carried = carriedNames(expression, before);
      const arms = expression.arms.map((arm) => ({ ...arm, guard: arm.guard === undefined ? undefined : this.guard(arm.guard, before), body: this.process(arm.body, before, (value, after) => carried.length === 0 ? value : tuple([value, ...carried.map((root) => reference(current(after, root, arm.loc), arm.loc))], arm.loc)) }));
      return carried.length === 0 ? next({ ...expression, subject, arms }, before) : carry({ ...expression, subject, arms }, carried, { versions: before, next });
    });
  }
  private guard(guard: Expression, versions: Versions): Expression { return writes(guard) ? fail(guard.loc, "internal error: a guard that writes a place reached threading") : this.read(guard, versions); }
  private read(expression: Expression, versions: Versions): Expression {
    if (expression.kind === "closure") { return { ...expression, body: this.process(expression.body, captured(versions), (value) => value) }; }
    if (expression.kind !== "reference") { return mapChildren(expression, (child) => this.read(child, versions)); }
    const { binding, loc } = expression;
    if (binding.type.kind === "function" && binding.type.modes !== undefined) { return fail(loc, `${binding.name} has mut or let parameters, so it is only called`); }
    const version = current(versions, binding, loc);
    return version === binding ? expression : { ...expression, binding: version };
  }
};

// Lowers a module's mut and let parameters, arguments, and assignments to values passed in and returned.
const threadModule = (module: ElaboratedModule): ElaboratedModule => {
  const threading = new Threading();
  const functions = module.functions.map((fn) => threading.function(fn));
  return { ...module, functions, imported: module.imported.map((binding) => threading.binding(binding)), impls: module.impls.map((impl) => ({ ...impl, methods: impl.methods.map((method) => ({ ...method, binding: threading.binding(method.binding) })) })) };
};

export { threadModule, threaded, writes };
