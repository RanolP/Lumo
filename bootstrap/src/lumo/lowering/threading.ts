import type { Argument, Binding, ElaboratedFunction, ElaboratedModule, Expression, Place, Statement } from "#src/lumo/typing/elaborated.ts";
import type { FunctionType, InlineMethod, Type } from "#src/lumo/typing/types.ts";
import { TreeResolver, children } from "#src/lumo/typing/elaborated.ts";
import type { Version, Versions } from "#src/lumo/lowering/places.ts";
import { assigned, declared, lastChange, readNames, writes, written } from "#src/lumo/lowering/place-names.ts";
import { atomic, bound, current, destructure, held, hold, letIn, local, put, reference, takeOut, tuple, unit } from "#src/lumo/lowering/places.ts";
import { bug, fail, modeOf, typeName } from "#src/lumo/typing/types.ts";
import { threadedFunction, threadedType } from "#src/lumo/lowering/threaded-types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";

type Next = (value: Expression, versions: Versions) => Expression;
type Call = Extract<Expression, { readonly kind: "call" }>;
type Match = Extract<Expression, { readonly kind: "match" }>;
type Block = Extract<Expression, { readonly kind: "block" }>;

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
// The first name around a fn written inside another that its body gives a new value, which would not leave it.
const lostChange = ({ parameters, body }: { readonly parameters: readonly Binding[]; readonly body: Expression }): Binding | undefined => {
  const inside = declared(body);
  return written(body).find((binding) => !parameters.includes(binding) && !inside.has(binding));
};

// Rewrites mut and let parameters, arguments, and assignment into values: each change binds a new name, which later code reads.
const Threading = class {
  // Gives every type in a body its threaded form, and every binding the one binding with that type.
  private readonly tree = new TreeResolver({ resolve: threadedType });
  public binding(binding: Binding): Binding { return this.tree.binding(binding); }
  public function(fn: ElaboratedFunction): ElaboratedFunction {
    const parameters = fn.parameters.map((parameter) => this.binding(parameter));
    const body = this.tree.expression(fn.body);
    return { ...fn, assigned: written(body), binding: this.binding(fn.binding), ...this.signature({ ...fn, parameters, body }, new Map()) };
  }
  // A signature's body, whatever writes it, a fn, a closure or a method: its mut parameters start with the values given and its
  // Let parameters without one, and their last values leave after its result. `outer` is what the names around it hold.
  private signature(source: { readonly signature: FunctionType; readonly parameters: readonly Binding[]; readonly body: Expression; readonly loc: Loc }, outer: Versions): { readonly signature: FunctionType; readonly parameters: readonly Binding[]; readonly body: Expression } {
    const { loc } = source;
    const passed = source.parameters.filter((parameter) => parameter.mode !== undefined);
    const versions = new Map<Binding, Version>([...outer, ...passed.map((parameter): [Binding, Version] => [parameter, parameter.mode === "let" ? "unassigned" : parameter])]);
    const body = this.process(source.body, versions, (value, after) => {
      const missing = passed.find((parameter) => after.get(parameter) === "unassigned");
      if (missing !== undefined) { return fail(missing.loc, `let parameter ${missing.name} has no value on some path to the end of the function`); }
      return withPlaces(value, passed, { after, loc });
    });
    return { signature: threadedFunction(source.signature), parameters: source.parameters.filter((parameter) => parameter.mode !== "let"), body };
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
  // What a call moves out of its places is taken once every other argument has its value, so none of them still reads it.
  private call(expression: Call, versions: Versions, next: Next): Expression {
    const { callee, arguments: args } = expression;
    const moved = movedPlaces(args);
    const others = args.map((arg) => arg.place !== undefined && moved.includes(arg.place) ? unit(arg.expression.loc) : arg.expression);
    const kept = others.some((other) => moved.some(({ binding }) => reads(other, binding)));
    return this.sequence([callee, ...others], { versions, kept }, ([value, ...items], after) => {
      const call: Call = { ...expression, callee: value, arguments: args.map((arg, index) => ({ ...arg, expression: items[index] })) };
      for (const { expression: read, place } of args) { if (place !== undefined && moved.includes(place)) { current(after, place.binding, read.loc); } }
      return args.some((arg) => arg.place !== undefined) ? unpack(call, moved, { versions: after, next }) : next(call, after);
    });
  }
  // A fn of an impl written in a with reads the names around it as a closure does: the values they hold where it is written.
  private choosing(block: Block, versions: Versions): Block {
    if (block.chosen === undefined) { return block; }
    const method = (inline: InlineMethod): InlineMethod => {
      const lost = lostChange(inline);
      return lost === undefined ? { ...inline, ...this.signature(inline, versions) } : fail(inline.loc, `fn ${inline.operation} written in a with cannot change ${lost.name}, whose new value would not leave it`);
    };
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
  // A closure copies what it reads when it is made, as every use of a name does; what it changes it takes as a parameter.
  private closure(expression: Extract<Expression, { readonly kind: "closure" }>, versions: Versions): Expression {
    const lost = lostChange(expression);
    return lost === undefined ? { ...expression, ...this.signature(expression, versions) } : fail(expression.loc, `a closure cannot change ${lost.name}, whose new value would not leave it; take it as a parameter of the closure: fn(mut ${lost.name}: ${typeName(lost.type)})`);
  }
  private guard(guard: Expression, versions: Versions): Expression { return writes(guard) ? bug(guard.loc, "a guard that writes a place reached threading") : this.read(guard, versions); }
  private read(expression: Expression, versions: Versions): Expression {
    if (expression.kind === "closure") { return this.closure(expression, versions); }
    if (expression.kind !== "reference") { return mapChildren(expression.kind === "block" ? this.choosing(expression, versions) : expression, (child) => this.read(child, versions)); }
    const { binding, loc } = expression;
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

export { mapChildren, threadModule };
export { writes } from "#src/lumo/lowering/place-names.ts";
