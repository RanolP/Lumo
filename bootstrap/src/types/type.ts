// The checker's types. They have no place: where a type is written is kept beside it, in the node that writes it (Place in
// Syntax.ts).
//
// Hash-consing: made() gives the one object of a type's spelling, so types spelled alike are ===, and what is worked out of
// A type once (types/normalize.ts) is known wherever it comes up. A spelling holds everything the type says, names that
// Identity does not see among them, so a type never comes back with another's labels; types/normalize.ts tells which
// Spellings are one type. Only made() builds a type: an object written out lacks Made.
import type { Cases } from "#src/dispatch.ts";
import { dispatch } from "#src/dispatch.ts";

// What made() gives every type: its number, by which a spelling names it.
class Made {
  readonly #number: number;
  public constructor(number: number) { this.#number = number; }
  public static has(value: object): boolean { return #number in value; }
  public static numberOf(type: Made): number { return type.#number; }
}

type Shape =
  // A struct's or enum's tag carries every type argument of its type, so the type's identity holds them; absent means none.
  | ({ readonly kind: "tag"; readonly captures?: readonly Capture[]; readonly value: string; readonly args?: readonly Type[] })
  // Labels, one for each item, name the fields a variant's tuple holds; type identity ignores them.
  | ({ readonly kind: "tuple"; readonly captures?: readonly Capture[]; readonly items: readonly Type[]; readonly labels?: readonly (string | undefined)[]; readonly hidden?: readonly boolean[] })
  | ({ readonly kind: "union"; readonly captures?: readonly Capture[]; readonly items: readonly Type[] })
  | ({ readonly kind: "name"; readonly captures?: readonly Capture[]; readonly name: string; readonly args: readonly Type[] })
  | ({ readonly kind: "mu"; readonly captures?: readonly Capture[]; readonly name: string; readonly body: Type })
  | ({ readonly kind: "thunk"; readonly aborts: boolean; readonly effects: readonly EffectReference[]; readonly computation: Type; readonly captures: readonly Capture[] })
  | ({ readonly kind: "return"; readonly value: Type })
  | ({ readonly kind: "function"; readonly aborts: boolean; readonly effects: readonly EffectReference[]; readonly parameters: readonly FunctionTypeParameter[]; readonly result: Type })
  | ({ readonly kind: "forall"; readonly parameters: readonly TypeParameter[]; readonly body: Type })
  | ({ readonly kind: "bundle"; readonly entries: readonly BundleTypeEntry[] })
  | ({ readonly kind: "handler"; readonly result: Type; readonly effects: readonly EffectReference[]; readonly capabilities: readonly CapabilityInstance[]; readonly captures: readonly Capture[] });
type Type = Made & Shape;

// A cap with its type arguments; a cap declared without type parameters is written without them, so `args` is absent.
interface CapabilityInstance {
  readonly capability: string;
  readonly args?: readonly Type[];
}

// What a capture set names. A program writes a variable in scope: a capability variable, by its name or, for a cap-name
// Variable such as `IntAdd[i32, i32, i32]`, its type arguments too, as a capability argument names the variable it
// Hands; or a value variable, whose captures it stands for. Names never collide, so the binder in scope tells which.
// The checker also opens call and clause scopes, which no program can name. Two captures name one binder exactly when
// Their numbers agree (captureId).
type Capture =
  | ({ readonly kind: "variable"; readonly name: string; readonly args?: readonly Type[] })
  | ({ readonly kind: "scope"; readonly scope: number });
type VariableCapture = Extract<Capture, { readonly kind: "variable" }>;

type CapabilityReference = CapabilityInstance & { readonly kind: "capability"; readonly name?: string };
type EffectReference = CapabilityReference;

// A type variable a declaration, function or forall binds. name is unique in its declaration; source is the name the
// Program wrote, which only diagnostics and the human form read.
interface TypeParameter {
  readonly name: string;
  readonly kindAnnotation?: string;
  readonly source?: string;
}

interface BundleTypeEntry {
  readonly tag: string;
  readonly type: Type;
}

// A function type's parameter; a named one can be named in the captures of the types after it. A source binds nothing:
// It is what the program wrote for a cap operation's parameter.
interface FunctionTypeParameter { readonly name?: string; readonly source?: string; readonly type: Type }

const isMade = (value: object): value is Type => Made.has(value);
const numberOf = (type: Type): number => Made.numberOf(type);

const listed = (types: readonly Type[] | undefined): string => types === undefined ? "" : `[${types.map((type) => numberOf(type)).join(",")}]`;
// A name is quoted, so no name can read as another part of a spelling.
const quoted = (text: string | undefined): string => text === undefined ? "" : JSON.stringify(text);
const instanceKey = (instance: CapabilityInstance): string => `${quoted(instance.capability)}${listed(instance.args)}`;
const effectsKey = (effects: readonly EffectReference[]): string => `{${effects.map((effect) => `${quoted(effect.name)}:${instanceKey(effect)}`).join(",")}}`;
const capturesKey = (captures: readonly Capture[] | undefined): string => captures === undefined ? "" : `@${captures.map((capture) => capture.kind === "scope" ? `<${capture.scope}>` : `${quoted(capture.name)}${listed(capture.args)}`).join(",")}`;
const parameterKey = ({ name, kindAnnotation, source }: TypeParameter): string => `${quoted(name)}:${quoted(kindAnnotation)}=${quoted(source)}`;

const spelling: Cases<Shape, string> = {
  tag: (type) => `t${quoted(type.value)}${listed(type.args)}${capturesKey(type.captures)}`,
  name: (type) => `n${quoted(type.name)}${listed(type.args)}${capturesKey(type.captures)}`,
  tuple: (type) => `p${listed(type.items)}${type.labels === undefined ? "" : JSON.stringify(type.labels)}${type.hidden === undefined ? "" : `h${type.hidden.map(Number).join("")}`}${capturesKey(type.captures)}`,
  union: (type) => `u${listed(type.items)}${capturesKey(type.captures)}`,
  mu: (type) => `m${quoted(type.name)}.${numberOf(type.body)}${capturesKey(type.captures)}`,
  thunk: (type) => `k${type.aborts ? "!" : ""}${effectsKey(type.effects)}${numberOf(type.computation)}${capturesKey(type.captures)}`,
  return: (type) => `r${numberOf(type.value)}`,
  function: (type) => `f${type.aborts ? "!" : ""}${effectsKey(type.effects)}(${type.parameters.map(({ name, source, type: item }) => `${quoted(name)}=${quoted(source)}:${numberOf(item)}`).join(",")})${numberOf(type.result)}`,
  forall: (type) => `a${type.parameters.map(parameterKey).join(",")}.${numberOf(type.body)}`,
  bundle: (type) => `b${type.entries.map(({ tag, type: entry }) => `${quoted(tag)}:${numberOf(entry)}`).join(",")}`,
  handler: (type) => `h${numberOf(type.result)}${effectsKey(type.effects)}for${type.capabilities.map(instanceKey).join(",")}${capturesKey(type.captures)}`,
};

// What a made type keeps of what it is given: the fields a type has, without a place, and without the optional ones unset.
const args = (given: { readonly args?: readonly Type[] }): { readonly args?: readonly Type[] } => given.args === undefined ? {} : { args: given.args };
const captured = (given: { readonly captures?: readonly Capture[] }): { readonly captures?: readonly Capture[] } => given.captures === undefined ? {} : { captures: given.captures.map((capture) => capture.kind === "scope" ? { kind: "scope", scope: capture.scope } : { kind: "variable", name: capture.name, ...args(capture) }) };
const plainEffect = (effect: EffectReference): EffectReference => ({ kind: "capability", ...effect.name === undefined ? {} : { name: effect.name }, capability: effect.capability, ...args(effect) });
const plain: Cases<Shape, Shape> = {
  tag: (type) => ({ kind: "tag", value: type.value, ...args(type), ...captured(type) }),
  name: (type) => ({ kind: "name", name: type.name, args: type.args, ...captured(type) }),
  tuple: (type) => ({ kind: "tuple", items: type.items, ...type.labels === undefined ? {} : { labels: type.labels }, ...type.hidden === undefined ? {} : { hidden: type.hidden }, ...captured(type) }),
  union: (type) => ({ kind: "union", items: type.items, ...captured(type) }),
  mu: (type) => ({ kind: "mu", name: type.name, body: type.body, ...captured(type) }),
  thunk: (type) => ({ kind: "thunk", aborts: type.aborts, effects: type.effects.map(plainEffect), computation: type.computation, captures: captured(type).captures ?? [] }),
  return: (type) => ({ kind: "return", value: type.value }),
  function: (type) => ({ kind: "function", aborts: type.aborts, effects: type.effects.map(plainEffect), parameters: type.parameters.map(({ name, source, type: item }) => ({ ...name === undefined ? {} : { name }, ...source === undefined ? {} : { source }, type: item })), result: type.result }),
  forall: (type) => ({ kind: "forall", parameters: type.parameters.map(({ name, kindAnnotation, source }) => ({ name, ...kindAnnotation === undefined ? {} : { kindAnnotation }, ...source === undefined ? {} : { source } })), body: type.body }),
  bundle: (type) => ({ kind: "bundle", entries: type.entries.map(({ tag, type: item }) => ({ tag, type: item })) }),
  handler: (type) => ({ kind: "handler", result: type.result, effects: type.effects.map(plainEffect), capabilities: type.capabilities.map((instance) => ({ capability: instance.capability, ...args(instance) })), captures: captured(type).captures ?? [] }),
};

const table = new Map<string, Type>();

const kept = (shape: Shape): Type => {
  const key = dispatch(shape, spelling);
  const known = table.get(key);
  if (known !== undefined) {return known;}
  const type = Object.assign(new Made(table.size), dispatch(shape, plain));
  table.set(key, type);
  return type;
};

type OfKind<Union extends { readonly kind: string }, Kind extends string> = Extract<Union, { readonly kind: Kind }>;

// The type of the shape.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a spelling begins with its kind, so the type is of the shape's
const made = <Given extends Shape>(shape: Given): OfKind<Type, Given["kind"]> => kept(shape) as OfKind<Type, Given["kind"]>;

// What the type says, without what makes it a type.
// oxlint-disable-next-line typescript/no-misused-spread -- a type's fields are its shape
const shapeOf = (type: Type): Shape => ({ ...type });

// The type with the changes.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the changes are to fields of the kind, which stays
const changed = <Given extends Type>(type: Given, changes: Partial<OfKind<Shape, Given["kind"]>>): OfKind<Type, Given["kind"]> => kept({ ...shapeOf(type), ...changes }) as OfKind<Type, Given["kind"]>;

// The capture that names the capability variable a cap instance names, and back.
const variableCapture = (instance: CapabilityInstance): VariableCapture => instance.args === undefined ? { kind: "variable", name: instance.capability } : { kind: "variable", name: instance.capability, args: instance.args };
const capturedInstance = (capture: VariableCapture): CapabilityInstance => capture.args === undefined ? { capability: capture.name } : { capability: capture.name, args: capture.args };

export type { BundleTypeEntry, CapabilityInstance, CapabilityReference, Capture, EffectReference, FunctionTypeParameter, Shape, Type, TypeParameter, VariableCapture };
export { capturedInstance, changed, isMade, made, numberOf, shapeOf, variableCapture };
