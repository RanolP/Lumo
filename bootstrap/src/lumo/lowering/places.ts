import type { Argument, Binding, Expression, Pattern, Place } from "#src/lumo/typing/elaborated.ts";
import type { Type, VariantDefinition } from "#src/lumo/typing/types.ts";
import { fail, modeOf, substitute, typeName } from "#src/lumo/typing/types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";

// What a name holds at a point of a body: its current binding, no value yet (a let parameter), or nothing a closure may read.
type Version = Binding | "unassigned" | "captured";
type Versions = Readonly<ReadonlyMap<Binding, Version>>;

const reference = (binding: Binding, loc: Loc): Expression => ({ loc, type: binding.type, mode: modeOf(binding.type), kind: "reference", binding });
const unit = (loc: Loc): Expression => ({ loc, type: { kind: "unit" }, mode: modeOf({ kind: "unit" }), kind: "unit" });
const local = (name: string, type: Type, loc: Loc): Binding => ({ kind: "local", name, type, loc });
const held = (name: string, type: Type, loc: Loc): Binding => ({ kind: "local", name, type, loc, internal: true });
const fieldLocal = (type: Type, loc: Loc): Binding => ({ kind: "local", name: "field", type, loc, generated: true });
const bound = (binding: Binding): Pattern => ({ kind: "binding", loc: binding.loc, type: binding.type, binding });
const argument = (expression: Expression): Argument => ({ expression, slotType: expression.type, slotMode: modeOf(expression.type) });
const tuple = (items: readonly Expression[], loc: Loc): Expression => {
  const type: Type = { kind: "tuple", elements: items.map((item) => item.type) };
  return { loc, type, mode: modeOf(type), kind: "tuple", fields: items.map((item) => argument(item)), threaded: true };
};
// `match subject { pattern => body }`, which binds the pattern's names in body.
const destructure = (subject: Expression, arm: { readonly pattern: Pattern; readonly body: Expression }): Expression => ({ loc: subject.loc, type: arm.body.type, mode: arm.body.mode, kind: "match", subject, arms: [{ loc: subject.loc, patterns: [arm.pattern], guard: undefined, body: arm.body, slotMode: "computation" }] });
// `{ let binding = value; body }`
const letIn = (binding: Binding, value: Expression, body: Expression): Expression => ({ loc: value.loc, type: body.type, mode: body.mode, kind: "block", statements: [{ kind: "let", loc: value.loc, binding, value, slotMode: "computation" }], result: body });
const atomic = (expression: Expression): boolean => ["reference", "unit", "integer", "float", "string", "closure"].includes(expression.kind);
// A value later code reads after something else runs is held in a name first, so it is computed in source order.
const hold = (value: Expression, next: (held: Expression) => Expression): Expression => {
  if (atomic(value)) { return next(value); }
  const kept = held("value", value.type, value.loc);
  return letIn(kept, value, next(reference(kept, value.loc)));
};

const current = (versions: Versions, binding: Binding, loc: Loc): Binding => {
  const version = versions.get(binding) ?? binding;
  if (version === "unassigned") { return fail(loc, `${binding.name} is read before it has a value`); }
  if (version === "captured") { return fail(loc, `a closure cannot capture mut or let parameter ${binding.name}; take it as a parameter of the closure: fn(mut ${binding.name}: ${typeName(binding.type)})`); }
  return version;
};

// The field types of a tuple or a struct, and the struct's variant.
const fieldTypes = (type: Type, loc: Loc): { readonly variant: VariantDefinition | undefined; readonly types: readonly Type[] } => {
  if (type.kind === "tuple") { return { variant: undefined, types: type.elements }; }
  if (type.kind !== "enum") { return fail(loc, "internal error: a place's field is not in a tuple or a struct"); }
  const [variant] = type.definition.variants;
  const replacements = new Map(type.definition.typeParameters.map((parameter, position) => [parameter, type.arguments[position]]));
  return { variant, types: variant.fields.map((field) => substitute(field.type, replacements)) };
};
// The value of each place by the place, and the whole built again around new values for them.
type Values = Readonly<ReadonlyMap<Place, Expression>>;
type Taken = (values: Values, back: (values: Values) => Expression) => Expression;
// The places of one name from `depth` steps into it on.
interface Inside { readonly places: readonly Place[]; readonly depth: number }

// Takes `whole` apart down to the places in it, which do not overlap. Each level is taken apart once, so the places'
// Values are moved out of it, and the other fields wait in names until it is built again.
const takeApart = (whole: Expression, { places, depth }: Inside, next: Taken): Expression => {
  const { loc, type } = whole;
  const { variant, types } = fieldTypes(type, loc);
  const fields = types.map((field) => fieldLocal(field, loc));
  const build = (items: readonly Expression[]): Expression => variant === undefined ? tuple(items, loc) : { loc, type, mode: modeOf(type), kind: "variant", variant, fields: items.map((item) => argument(item)), fieldEvaluationOrder: items.map((_item, position) => position), threaded: true };
  const descend = (index: number, taken: Values, backs: readonly ((values: Values) => Expression)[]): Expression => {
    if (index === fields.length) { return next(taken, (values) => build(backs.map((back) => back(values)))); }
    const field = reference(fields[index], loc);
    const inside = places.filter((place) => place.path[depth] === index);
    const ending = inside.find((place) => place.path.length === depth + 1);
    if (ending !== undefined) { return descend(index + 1, new Map([...taken, [ending, field]]), [...backs, (values): Expression => values.get(ending) ?? field]); }
    if (inside.length === 0) { return descend(index + 1, taken, [...backs, (): Expression => field]); }
    return takeApart(field, { places: inside, depth: depth + 1 }, (values, back) => descend(index + 1, new Map([...taken, ...values]), [...backs, back]));
  };
  const parts = fields.map((field) => bound(field));
  const pattern: Pattern = variant === undefined ? { kind: "tuple", loc, type, fields: parts } : { kind: "variant", loc, type, variant, fields: parts };
  return destructure(whole, { pattern, body: descend(0, new Map(), []) });
};

// What a name that has a value holds, as a place; a name without one yet can only be given one.
const wholeName = (place: Place, versions: Versions, loc: Loc): Values => versions.get(place.binding) === "unassigned" ? new Map() : new Map([[place, reference(current(versions, place.binding, loc), loc)]]);

interface At { readonly versions: Versions; readonly loc: Loc }
type Store = (values: Values, next: (versions: Versions) => Expression) => Expression;
/**
 * Takes the values of places out of the names that hold them, and gives how to put new ones in: each name then has a new
 * binding, which later code reads. Between the two nothing else holds what was taken (lumo.typ, mut, let 매개변수).
 * @param {readonly Place[]} places The places, which do not overlap.
 * @param {At} at What each name holds there, and where the places change.
 * @param {(values: Values, store: Store) => Expression} next What is done with the values.
 * @returns {Expression} The expression that takes the names apart around what is done.
 */
const takeOut = (places: readonly Place[], { versions, loc }: At, next: (values: Values, store: Store) => Expression): Expression => {
  const first = places.at(0);
  if (first === undefined) { return next(new Map(), (_values, after) => after(versions)); }
  const { binding, path } = first;
  const version: Binding = { ...local(binding.name, binding.type, loc), changed: loc };
  const finish: Taken = (values, back) => takeOut(places.filter((place) => place.binding !== binding), { versions, loc }, (others, store) =>
    next(new Map([...values, ...others]), (changed, after) => store(changed, (stored) => letIn(version, back(changed), after(new Map([...stored, [binding, version]]))))));
  if (path.length === 0) { return finish(wholeName(first, versions, loc), (values) => values.get(first) ?? unit(loc)); }
  return takeApart(reference(current(versions, binding, loc), loc), { places: places.filter((place) => place.binding === binding), depth: 0 }, finish);
};
// Gives places new values; what they held before is dropped.
const put = (values: Values, at: At, next: (versions: Versions) => Expression): Expression => takeOut([...values.keys()], at, (_old, store) => store(values, next));

export { atomic, bound, current, destructure, held, hold, letIn, local, put, reference, takeOut, tuple, unit };
export type { Version, Versions };
