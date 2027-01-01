import type { Argument, Binding, ElaboratedFunction, ElaboratedModule, Expression, Place, Statement } from "#src/lumo/typing/elaborated.ts";
import type { FunctionType, InlineMethod, Type } from "#src/lumo/typing/types.ts";
import type { Version, Versions } from "#src/lumo/lowering/places.ts";
import { assigned, declared, lastChange, readNames, writes, written } from "#src/lumo/lowering/place-names.ts";
import { atomic, bound, current, destructure, held, hold, letIn, local, put, reference, takeOut, tuple, unit } from "#src/lumo/lowering/places.ts";
import { fail, modeOf } from "#src/lumo/typing/types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { children } from "#src/lumo/typing/elaborated.ts";

type Next = (value: Expression, versions: Versions) => Expression;
type Call = Extract<Expression, { readonly kind: "call" }>;
type Match = Extract<Expression, { readonly kind: "match" }>;
type Block = Extract<Expression, { readonly kind: "block" }>;

// `fn next(mut self: Self): Option[Item]` becomes `fn (Self) -> (Option[Item], Self)`: the result carries each mut and let
// Parameter after it, in order, and let parameters leave the parameters.
const threaded = (signature: FunctionType): FunctionType => {
  const { modes, ...rest } = signature;
  if (modes === undefined) { return signature; }
  const passed = signature.parameters.filter((_type, index) => modes[index] !== "value");
  return { ...rest, parameters: signature.parameters.filter((_type, index) => modes[index] !== "let"), result: { kind: "tuple", elements: [signature.result, ...passed] } };
};

const mapChildren = (expression: Expression, map: (child: Expression) => Expression): Expression => {
  switch (expression.kind) {
    case "tuple": case "variant": { return { ...expression, fields: expression.fields.map((field) => ({ ...field, expression: map(field.expression) })) }; }
    case "call": { return { ...expression, callee: map(expression.callee), arguments: expression.arguments.map((arg) => ({ ...arg, expression: map(arg.expression) })) }; }
    case "assign": case "abort": { return { ...expression, value: map(expression.value) }; }
    case "block": { return { ...expression, statements: expression.statements.map((statement): Statement => statement.kind === "let" ? { ...statement, value: map(statement.value) } : { ...statement, expression: map(statement.expression) }), result: expression.result === undefined ? undefined : map(expression.result) }; }
    case "match": { return { ...expression, subject: map(expression.subject), arms: expression.arms.map((arm) => ({ ...arm, guard: arm.guard === undefined ? undefined : map(arm.guard), body: map(arm.body) })) }; }
    case "closure": case "reference": case "integer": case "float": case "string": case "unit": { return expression; }
    default: { const exhaustive: never = expression; return exhaustive; }
  }
};

interface Passed { readonly place: NonNullable<Argument["place"]>; readonly out: Binding }

// Whether an expression reads a name, in a closure in it too.
const reads = (expression: Expression, binding: Binding): boolean => (expression.kind === "reference" && expression.binding === binding) || children(expression).some((child) => reads(child, binding));
// The mut arguments whose places are taken when the call runs. A later argument that changes the name would change what
// Was passed, so such a place's value is copied where it is written.
const movedPlaces = (args: readonly Argument[]): readonly Place[] => args.flatMap(({ place }: Argument, index) => place?.mode === "mut" && !args.slice(index + 1).some((later) => written(later.expression).includes(place.binding)) ? [place] : []);

// A call with mut or let arguments returns a tuple: its result, then each place's new value, which the places take.
// While it runs, no name holds what was moved into it.
const unpack = (call: Call, moved: readonly Place[], { versions, next }: { readonly versions: Versions; readonly next: Next }): Expression => {
  const { loc } = call;
  const places = call.arguments.flatMap(({ place, slotType }: Argument): readonly Passed[] => place === undefined ? [] : [{ place, out: place.mode === "let" ? place.binding : { ...local(place.binding.name, slotType, loc), changed: loc } }]);
  const result = held("result", call.type, loc);
  const type: Type = { kind: "tuple", elements: [call.type, ...places.map(({ out }: Passed) => out.type)] };
  const news = new Map(places.flatMap(({ place, out }: Passed): readonly [Place, Expression][] => place.mode === "mut" ? [[place, reference(out, loc)]] : []));
  return takeOut(moved, { versions, loc }, (values, store) => {
    const args = call.arguments.flatMap(({ place, expression, slotType, slotMode }: Argument) => place?.mode === "let" ? [] : [{ expression: (place === undefined ? undefined : values.get(place)) ?? expression, slotType, slotMode }]);
    const subject: Expression = { ...call, type, mode: modeOf(type), arguments: args };
    const fields = [result, ...places.map(({ out }: Passed) => out)].map((binding) => bound(binding));
    const copied = new Map([...news].filter(([place]: readonly [Place, Expression]) => !moved.includes(place)));
    return destructure(subject, { pattern: { kind: "tuple", loc, type, fields }, body: store(news, (after) => put(copied, { versions: after, loc }, (stored) => next(reference(result, loc), stored))) });
  });
};

// Names leave a block or match in the order their function lists them, so that a call in tail position returns what the
// Function returns, however the block changed them, and stays a tail call.
const inOrder = (names: readonly Binding[], versions: Versions): readonly Binding[] => {
  const position = new Map([...versions.keys()].map((binding, index) => [binding, index]));
  return names.toSorted((left, right) => (position.get(left) ?? versions.size) - (position.get(right) ?? versions.size));
};

// A value with the values that `places` have after it, or alone when there are none.
const withPlaces = (value: Expression, places: readonly Binding[], { after, loc }: { readonly after: Versions; readonly loc: Loc }): Expression => places.length === 0 ? value : tuple([value, ...places.map((root) => reference(current(after, root, loc), loc))], loc);

// What a match or a with's block that changes names is after threading, given those it returns with its result.
type Carrier = (carried: readonly Binding[]) => Match | Block;
// A match that changes names known before it returns the new values of those the code after it reads, and that code takes
// Them. One it does not read ends inside, so that a call after the last change to it is still the last thing done.
const carry = (inner: Match | Block, names: readonly Binding[], { versions, next: rest, carrier }: { readonly versions: Versions; readonly next: Next; readonly carrier: Carrier }): Expression => {
  const { loc } = inner;
  const result = held("result", inner.type, loc);
  const after = names.map((root): readonly [Binding, Binding] => [root, { ...local(root.name, root.type, loc), changed: lastChange(inner, root) }]);
  const body = rest(reference(result, loc), new Map<Binding, Version>([...versions, ...after]));
  const read = readNames(body, new Set(after.map(([, version]) => version)));
  const [roots, taken] = [after.filter(([, version]) => read.has(version)).map(([root]) => root), after.flatMap(([, version]) => read.has(version) ? [version] : [])];
  if (roots.length === 0) { return letIn(result, carrier([]), body); }
  const type: Type = { kind: "tuple", elements: [inner.type, ...roots.map((root) => root.type)] };
  return destructure({ ...carrier(roots), type, mode: modeOf(type) }, { pattern: { kind: "tuple", loc, type, fields: [result, ...taken].map((binding) => bound(binding)) }, body });
};
// The names a match carries out: those an arm may change that hold a value before it or get one on every arm. A name an
// Arm binds itself is not seen outside it.
const carriedNames = (match: Match, versions: Versions): readonly Binding[] => {
  const inside = declared({ ...match, subject: unit(match.loc) });
  const changed = [...new Set(match.arms.flatMap((arm) => written(arm.body)))].filter((root) => !inside.has(root));
  return inOrder(changed, versions).filter((root) => typeof (versions.get(root) ?? root) !== "string" || match.arms.every((arm) => assigned(arm.body).has(root)));
};
// The names a with's block carries out: those it may change, outside the names it binds itself, that hold a value
// Before it or get one on every path through it.
const blockChanged = (block: Block, versions: Versions): readonly Binding[] => {
  const inside = declared(block);
  return inOrder([...new Set(written(block))], versions).filter((root) => !inside.has(root) && (typeof (versions.get(root) ?? root) !== "string" || assigned(block).has(root)));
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
    return { ...fn, assigned: written(fn.body), binding: this.binding(fn.binding), signature: threaded(fn.signature), parameters: fn.parameters.filter((parameter) => parameter.mode !== "let"), body };
  }
  private process(expression: Expression, versions: Versions, next: Next): Expression {
    return writes(expression) ? this.write(expression, versions, next) : next(this.read(expression, versions), versions);
  }
  private write(expression: Expression, versions: Versions, next: Next): Expression {
    switch (expression.kind) {
      case "assign": { return this.process(expression.value, versions, (value, after) => hold(value, (kept) => put(new Map([[expression.place, kept]]), { versions: after, loc: value.loc }, (stored) => next(unit(expression.loc), stored)))); }
      case "call": { return this.call(expression, versions, next); }
      case "block": { return expression.chosen === undefined ? this.statements(expression.statements, expression, { versions, next }) : this.chosenBlock(expression, versions, next); }
      case "match": { return this.match(expression, versions, next); }
      // An abort writes nothing: the places keep the values they had before it.
      case "abort": { return this.process(expression.value, versions, (value, after) => next({ ...expression, value }, after)); }
      case "tuple": case "variant": { return this.fields(expression, versions, next); }
      case "closure": case "reference": case "integer": case "float": case "string": case "unit": { return next(this.read(expression, versions), versions); }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }
  private fields(expression: Extract<Expression, { readonly kind: "tuple" | "variant" }>, versions: Versions, next: Next): Expression {
    const order = expression.kind === "variant" ? expression.fieldEvaluationOrder : expression.fields.map((_field, index) => index);
    return this.sequence(order.map((index) => expression.fields[index].expression), { versions }, (values, after) => {
      const placed = new Map(order.map((index, position) => [index, values[position]]));
      return next({ ...expression, fields: expression.fields.map((field, index) => ({ ...field, expression: placed.get(index) ?? field.expression })) }, after);
    });
  }
  // Each expression runs in order; one whose value is used after a later one writes, or `kept`, is held in a name.
  private sequence(expressions: readonly Expression[], { versions, kept = false }: { readonly versions: Versions; readonly kept?: boolean }, next: (values: readonly Expression[], versions: Versions) => Expression): Expression {
    const first = expressions.at(0);
    if (first === undefined) { return next([], versions); }
    const rest = expressions.slice(1);
    const later = kept || rest.some((expression) => writes(expression));
    return this.process(first, versions, (value, after) => {
      const keep = (item: Expression): Expression => this.sequence(rest, { versions: after, kept }, (items, final) => next([item, ...items], final));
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
    // Carry gives the block the type of its result and the places after it, as it does a match.
    const carrier = (carried: readonly Binding[]): Block => ({
      ...this.choosing(block, versions),
      statements: [],
      result: this.statements(block.statements, block, { versions, next: (value, after) => withPlaces(value, carried, { after, loc }) }),
      ...aborts && carried.length > 0 && { carried: carried.map((root) => reference(current(versions, root, loc), loc)) },
    });
    return changed.length === 0 ? next(carrier([]), versions) : carry(block, changed, { versions, next, carrier });
  }
  // A function with mut or let parameters is named only as a callee, where it takes its threaded type.
  // What a call moves out of its places is taken once every other argument has its value, so none of them still reads it.
  private call(expression: Call, versions: Versions, next: Next): Expression {
    const { callee, arguments: args } = expression;
    const named = callee.kind === "reference" && callee.type.kind === "function" ? { ...callee, binding: this.binding(callee.binding), type: threaded(callee.type) } : callee;
    const moved = movedPlaces(args);
    const others = args.map((arg) => arg.place !== undefined && moved.includes(arg.place) ? unit(arg.expression.loc) : arg.expression);
    const kept = others.some((other) => moved.some(({ binding }) => reads(other, binding)));
    return this.sequence([named, ...others], { versions, kept }, ([value, ...items], after) => {
      const call: Call = { ...expression, callee: value, arguments: args.map((arg, index) => ({ ...arg, expression: items[index] })) };
      for (const { expression: read, place } of args) { if (place !== undefined && moved.includes(place)) { current(after, place.binding, read.loc); } }
      return args.some((arg) => arg.place !== undefined) ? unpack(call, moved, { versions: after, next }) : next(call, after);
    });
  }
  // A fn of an impl written in a with reads the names around it as a closure does: the values they hold where it is written.
  // One that writes a place is refused later (resolutions.ts).
  private choosing(block: Block, versions: Versions): Block {
    if (block.chosen === undefined) { return block; }
    const method = (inline: InlineMethod): InlineMethod => writes(inline.body) ? inline : { ...inline, body: this.read(inline.body, versions) };
    return { ...block, chosen: block.chosen.map((resolution) => resolution.impl.inline === undefined ? resolution : { ...resolution, impl: { ...resolution.impl, inline: resolution.impl.inline.map((inline) => method(inline)) } }) };
  }
  // A guard writes no place (typing/arms.ts): it reads the places as they are before the match on every path.
  private match(expression: Match, versions: Versions, next: Next): Expression {
    return this.process(expression.subject, versions, (subject, before) => {
      const names = carriedNames(expression, before);
      const carrier = (carried: readonly Binding[]): Match => ({ ...expression, subject, arms: expression.arms.map((arm) => ({ ...arm, guard: arm.guard === undefined ? undefined : this.guard(arm.guard, before), body: this.process(arm.body, before, (value, after) => withPlaces(value, carried, { after, loc: arm.loc })) })) });
      return names.length === 0 ? next(carrier([]), before) : carry(expression, names, { versions: before, next, carrier });
    });
  }
  private guard(guard: Expression, versions: Versions): Expression { return writes(guard) ? fail(guard.loc, "internal error: a guard that writes a place reached threading") : this.read(guard, versions); }
  private read(expression: Expression, versions: Versions): Expression {
    if (expression.kind === "closure") { return { ...expression, body: this.process(expression.body, captured(versions), (value) => value) }; }
    if (expression.kind !== "reference") { return mapChildren(expression.kind === "block" ? this.choosing(expression, versions) : expression, (child) => this.read(child, versions)); }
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

export { mapChildren, threadModule, threaded };
export { writes } from "#src/lumo/lowering/place-names.ts";
