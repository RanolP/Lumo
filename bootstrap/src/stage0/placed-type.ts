// The checker's type a written one is, and apart from it the places it and its parts are written at, which validateType
// (types/validate.ts) reads beside it.
import type { CapabilityInstance, Capture, Cases, EffectReference, Place, Type } from "#src/syntax.ts";
import type { WrittenCapabilityInstance, WrittenCapture, WrittenEffectReference, WrittenType } from "#src/stage0/written-type.ts";
import { dispatch, made } from "#src/syntax.ts";

interface PlacedType { readonly type: Type; readonly place: Place }

const at = (written: WrittenType, type: Type, parts: readonly Place[]): PlacedType => ({ type, place: parts.length === 0 ? { loc: written.loc } : { loc: written.loc, parts } });
const places = (placed: readonly { readonly place: Place }[]): readonly Place[] => placed.map(({ place }) => place);
// eslint-disable-next-line no-use-before-define -- types nest
const inner = (written: WrittenType): PlacedType => placedType(written);
const all = (written: readonly WrittenType[]): readonly PlacedType[] => written.map((item) => inner(item));
const argumentsOf = (args: readonly WrittenType[] | undefined): { readonly args?: readonly Type[]; readonly parts?: readonly Place[] } => {
  if (args === undefined) {return {};}
  const placed = all(args);
  return { args: placed.map(({ type }) => type), parts: places(placed) };
};
const placedInstance = ({ capability, args, loc }: WrittenCapabilityInstance): CapabilityInstance & Place => ({ capability, loc, ...argumentsOf(args) });
const placedEffect = (effect: WrittenEffectReference): EffectReference & Place => ({ kind: "capability", ...effect.name === undefined ? {} : { name: effect.name }, ...placedInstance(effect) });
const placeOf = ({ loc, parts }: Place): Place => parts === undefined ? { loc } : { loc, parts };
const capture = (written: WrittenCapture): Capture => {
  if (written.kind === "scope") {return { kind: "scope", scope: written.scope };}
  const { args } = argumentsOf(written.args);
  return { kind: "variable", name: written.name, ...args === undefined ? {} : { args } };
};
const captured = (captures: readonly WrittenCapture[] | undefined): { readonly captures?: readonly Capture[] } => captures === undefined ? {} : { captures: captures.map((item) => capture(item)) };

const placing: Cases<WrittenType, PlacedType> = {
  tag: (written) => {
    const { args, parts = [] } = argumentsOf(written.args);
    return at(written, made({ kind: "tag", value: written.value, ...args === undefined ? {} : { args }, ...captured(written.captures) }), parts);
  },
  name: (written) => {
    const args = all(written.args);
    return at(written, made({ kind: "name", name: written.name, args: args.map(({ type }) => type), ...captured(written.captures) }), places(args));
  },
  tuple: (written) => {
    const items = all(written.items);
    return at(written, made({ kind: "tuple", items: items.map(({ type }) => type), labels: written.labels, hidden: written.hidden, ...captured(written.captures) }), places(items));
  },
  union: (written) => {
    const items = all(written.items);
    return at(written, made({ kind: "union", items: items.map(({ type }) => type), ...captured(written.captures) }), places(items));
  },
  mu: (written) => {
    const body = inner(written.body);
    return at(written, made({ kind: "mu", name: written.name, body: body.type, ...captured(written.captures) }), [body.place]);
  },
  thunk: (written) => {
    const effects = written.effects.map((item) => placedEffect(item));
    const computation = inner(written.computation);
    return at(written, made({ kind: "thunk", aborts: written.aborts, effects, computation: computation.type, captures: written.captures.map((item) => capture(item)) }), [...effects.map((item) => placeOf(item)), computation.place]);
  },
  return: (written) => {
    const value = inner(written.value);
    return at(written, made({ kind: "return", value: value.type }), [value.place]);
  },
  function: (written) => {
    const effects = written.effects.map((item) => placedEffect(item));
    const parameters = all(written.parameters.map(({ type }) => type));
    const result = inner(written.result);
    return at(written, made({ kind: "function", aborts: written.aborts, effects, parameters: written.parameters.map(({ name, source }, index) => ({ name, source, type: parameters[index].type })), result: result.type }), [...effects.map((item) => placeOf(item)), ...places(parameters), result.place]);
  },
  forall: (written) => {
    const body = inner(written.body);
    return at(written, made({ kind: "forall", parameters: written.parameters, body: body.type }), [...written.parameters.map(({ loc }) => ({ loc })), body.place]);
  },
  bundle: (written) => {
    const entries = all(written.entries.map(({ type }) => type));
    return at(written, made({ kind: "bundle", entries: written.entries.map(({ tag }, index) => ({ tag, type: entries[index].type })) }), written.entries.map(({ loc }, index) => ({ loc, parts: [entries[index].place] })));
  },
  handler: (written) => {
    const result = inner(written.result);
    const effects = written.effects.map((item) => placedEffect(item));
    const capabilities = written.capabilities.map((item) => placedInstance(item));
    return at(written, made({ kind: "handler", result: result.type, effects, capabilities, captures: written.captures.map((item) => capture(item)) }), [result.place, ...effects.map((item) => placeOf(item)), ...capabilities.map((item) => placeOf(item))]);
  },
};

const placedType = (written: WrittenType): PlacedType => dispatch(written, placing);

export type { PlacedType };
export { placedEffect, placedInstance, placedType };
