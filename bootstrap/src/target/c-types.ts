import type { Aliases, Capabilities } from "#src/types/declarations.ts";
import type { EffectReference, Type, TypeParameter } from "#src/syntax.ts";
import { capabilityKey, inCapabilityOrder } from "#src/types/normalize.ts";
import { describe, describeCapability } from "#src/types/describe.ts";
import { mapChildTypes, substitute } from "#src/types/substitute.ts";
import { resultC, signatureArguments } from "#src/target/c-signature.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { unreachable } from "#src/diagnostic.ts";

const withoutCaptures = (type: Type): Type => {
  const inner = mapChildTypes(type, withoutCaptures);
  return "captures" in inner ? { ...inner, captures: [] } : inner;
};
const keyOf = (type: Type): string => JSON.stringify(withoutCaptures(type), (key, value: unknown) => key === "loc" ? undefined : value);

const parameterType = (type: Type, types: Readonly<CTypes>): Type => {
  const source = types.expand(type);
  return ["return", "function", "forall", "handler", "bundle"].includes(source.kind) ? { kind: "thunk", computation: type, aborts: false, effects: [], captures: [], loc: type.loc } : type;
};

const nativeIntegers = new Map([
  ["u8", "uint8_t"], ["u16", "uint16_t"], ["u32", "uint32_t"], ["u64", "uint64_t"],
  ["i8", "int8_t"], ["i16", "int16_t"], ["i32", "int32_t"], ["i64", "int64_t"],
  ["usize", "size_t"], ["isize", "ptrdiff_t"],
]);
const primitive = (source: Type, native: string, witness: string): CType => ({ source, key: keyOf(source), kind: ["pointer", "string", "region"].includes(witness) ? "pointer" : "plain", native, witness: `&lumo_w_${witness}`, fields: [] });

const witnessStorage = (type: CType): string | undefined => {
  if (type.native === undefined) {return undefined;}
  const fields = type.kind === "tuple" || type.kind === "sum" ? type.fields : [];
  const children = fields.map((member) => witnessStorage(member.type));
  return children.includes(undefined) ? undefined : `LUMO_ALIGN_CONSTANT(sizeof(LumoWitness) + ${fields.length} * sizeof(LumoField)${children.map((child) => ` + ${child}`).join("")})`;
};

const compound = (source: Type, fields: readonly CField[], types: Readonly<CTypes>): CType => {
  const name = types.fresh(source.kind === "union" ? "sum" : "tuple");
  const sum = source.kind === "union";
  const native = fields.every((field) => field.type.native !== undefined) ? name : undefined;
  if (native !== undefined) {
    const members = fields.map((field) => `${field.type.native} ${field.name};`).join(" ");
    types.declare(`typedef ${sum ? `union { ${members} }` : `struct { ${members || "unsigned char unused;"} }`} ${name};`);
    const entries = fields.map((field) => `{${field.type.witness}, offsetof(${name}, ${field.name}), ${field.tag === undefined ? 0 : types.tag(field.tag)}}`);
    types.declare(`static const LumoField ${name}_fields[] = {${entries.join(", ")}};`, `static const LumoWitness ${name}_w = {sizeof(${name}), _Alignof(${name}), lumo_aggregate_dup, lumo_aggregate_drop, ${fields.length}, ${name}_fields, ${sum}};`);
  }
  return { source, key: keyOf(source), kind: sum ? "sum" : "tuple", native, witness: native === undefined ? undefined : `&${name}_w`, fields };
};

const requirementName = (effect: EffectReference): string => effect.name ?? describeCapability(effect);

const signature = (source: Extract<Type, { readonly kind: "function" | "thunk" }>, parameters: readonly TypeParameter[], types: Readonly<CTypes>): CSignature => {
  const effects = source.effects.map((effect, position): CEffect => ({ ...types.effect(effect), position })).toSorted((left, right) => left.name.localeCompare(right.name));
  const evidence = types.fresh("evidence");
  types.declare(`typedef struct { ${effects.map((effect) => `${types.cap(effect.capability).native} ${effect.field};`).join(" ") || "unsigned char unused;"} } ${evidence};`);
  return { parameters: source.kind === "function" ? source.parameters.map((parameter) => types.lower(parameterType(parameter, types))) : [], types: parameters.filter((parameter) => parameter.kindAnnotation !== "capture"), effects, evidence, result: types.lower(source.kind === "function" ? source.result : source.computation), aborts: source.aborts };
};

const closureType = (source: Extract<Type, { readonly kind: "function" | "thunk" }>, parameters: readonly TypeParameter[], types: Readonly<CTypes>): CType => {
  const name = types.fresh("closure_type");
  const shape = signature(source, parameters, types);
  types.declare(`typedef struct ${name} ${name};`, `struct ${name} { LumoEnv env; ${resultC(shape)} (*code)(${signatureArguments(shape, `${name} *`, false).join(", ")}); };`);
  return { source, key: keyOf(source), kind: "closure", native: `${name} *`, witness: "&lumo_w_pointer", fields: [], signature: shape };
};

const discriminant = (item: Type): string | undefined => {
  if (item.kind === "tag") {return item.value;}
  if (item.kind === "tuple") {const first = item.items.at(0); return first?.kind === "tag" ? first.value : undefined;}
  return undefined;
};
const sums = (source: Extract<Type, { readonly kind: "union" }>, types: Readonly<CTypes>): CType => {
  const cases = source.items.map(types.expand);
  if (cases.every((item) => item.kind === "tag")) {return primitive(source, "int", "tag");}

  const tags = cases.map((item) => discriminant(item));
  if (tags.some((tag) => tag === undefined) || new Set(tags).size !== tags.length) {throw new Error(`C representation of ${describe(source)} is undecided`);}
  return compound(source, cases.map((item, index) => ({ name: `case_${index}`, type: types.lower(item), tag: discriminant(item) })), types);
};
const pointerSlots = (source: Extract<Type, { readonly kind: "handler" | "bundle" }>, types: Readonly<CTypes>): CType => {
  const fields: readonly CField[] = source.kind === "handler" ? source.capabilities.map((instance, index) => ({ name: `slot_${index}`, type: types.cap(instance.capability, instance.args) })) : source.entries.toSorted((left, right) => left.tag.localeCompare(right.tag)).map((entry, index) => ({ name: `slot_${index}`, type: types.lower(entry.type), tag: entry.tag }));
  const name = types.fresh(source.kind);
  const requirements = source.kind === "handler" ? source.effects.map((effect, position): CEffect => ({ ...types.effect(effect), position })).toSorted((left, right) => left.name.localeCompare(right.name)) : [];
  const required = `${name}_required`;
  types.declare(`typedef struct { ${requirements.map((effect) => `${types.cap(effect.capability).native} ${effect.field};`).join(" ") || "unsigned char unused;"} } ${required};`);
  types.declare(`typedef struct { LumoEnv env; ${fields.map((field) => `${field.type.native} ${field.name};`).join(" ")} } ${name};`);
  return { source, key: keyOf(source), kind: source.kind, native: `${name} *`, witness: "&lumo_w_pointer", fields, required, requirements };
};

// The built-in types besides integers, with their C type and witness.
const opaqueTypes = new Map<string, readonly [string, string]>([["String", ["LumoString *", "string"]], ["Bytes", ["LumoString *", "string"]], ["Block", ["LumoBlock", "block"]], ["Region", ["LumoRegion *", "region"]], ["!", ["LumoUnit", "unit"]]]);
const lowerName = (source: Extract<Type, { readonly kind: "name" }>, types: Readonly<CTypes>): CType => {
  const native = nativeIntegers.get(source.name);
  if (native !== undefined) {
    if (source.name === "usize" || source.name === "isize") {types.declare(`_Static_assert(${source.name === "usize" ? `SIZE_MAX == UINT${types.pointerWidth}_MAX` : `PTRDIFF_MAX == INT${types.pointerWidth}_MAX`}, "Lumo pointer width must be ${types.pointerWidth}");`);}
    return primitive(source, native, source.name);
  }
  const opaque = opaqueTypes.get(source.name);
  return opaque === undefined ? { source, key: keyOf(source), kind: "generic", fields: [] } : primitive(source, ...opaque);
};
const undecided = (source: Type): never => {throw new Error(`C representation of ${describe(source)} is undecided`);};
const lowerComputation = (source: Type, types: Readonly<CTypes>): CType => {
  switch (source.kind) {
    case "return": {return types.lower(source.value);}
    case "function": case "thunk": {return closureType(source, [], types);}
    case "forall": {
      const body = types.expand(source.body);
      return body.kind === "function" ? closureType(body, source.parameters, types) : undecided(source);
    }
    case "handler": case "bundle": {return pointerSlots(source, types);}
    case "mu": case "name": case "tag": case "tuple": case "union": {break;}
    default: {return unreachable(source);}
  }
  throw new Error(`C representation of ${describe(source)} is undecided`);
};
const lowerUncached = (source: Type, types: Readonly<CTypes>): CType => {
  switch (source.kind) {
    case "tag": {return primitive(source, "int", "tag");}
    case "name": {return lowerName(source, types);}
    case "tuple": {return source.items.length === 0 ? primitive(source, "LumoUnit", "unit") : compound(source, source.items.map((item, index) => ({ name: `field_${index}`, type: types.lower(item) })), types);}
    case "union": {return sums(source, types);}
    case "mu": {return primitive(source, "LumoMu *", "pointer");}
    case "bundle": case "forall": case "function": case "handler": case "return": case "thunk": {return lowerComputation(source, types);}
    default: {return unreachable(source);}
  }
};
const cap = (name: string, args: readonly Type[] = []): CType => ({ source: { kind: "name", name, args, loc: { line: 1, column: 1 } }, key: `cap:${name}`, kind: "pointer", native: `struct lumo_cap_${name} *`, witness: "&lumo_w_pointer", fields: [] });
const aliasArguments = (alias: NonNullable<ReturnType<Aliases["get"]>>, type: Extract<Type, { readonly kind: "name" }>): Readonly<ReadonlyMap<string, Type>> => new Map(alias.parameters.flatMap((parameter, index): readonly (readonly [string, Type])[] => {
  const argument = type.args.at(index);
  return argument === undefined ? [] : [[parameter.name, argument]];
}));
export const createTypes = ({ aliases, capabilities, pointerWidth }: { readonly aliases: Aliases; readonly capabilities: Capabilities; readonly pointerWidth: PointerWidth }, fresh: Readonly<CTypes>["fresh"], tag: Readonly<CTypes>["tag"]): Readonly<CTypes> => {
  const cache = new Map<string, CType>();
  const declarations: string[] = [];
  const expand = (type: Type): Type => {
    if (type.kind === "handler") {return { ...type, capabilities: inCapabilityOrder(type.capabilities) };}
    if (type.kind !== "name") {return type;}
    const alias = aliases.get(type.name);
    return alias === undefined ? type : expand(substitute(alias.body, aliasArguments(alias, type)));
  };
  const types: Readonly<CTypes> = {
    aliases, capabilities, pointerWidth, declarations, fresh, tag, expand, cap,
    declare: (...lines): void => {declarations.push(...lines);},
    lower: (type): CType => {
      const source = expand(type);
      const key = keyOf(source);
      const found = cache.get(key);
      if (found !== undefined) {return found;}
      const result = lowerUncached(source, types);
      cache.set(key, result);
      return result;
    },
    effect: (effect) => ({ name: requirementName(effect), key: capabilityKey(aliases, effect), capability: effect.capability, arguments: effect.args ?? [], field: `slot_${fresh("requirement")}` }),
  };
  return types;
};

// Mirror environment() and witness_size() with C constants, including metadata and padding.
export const muLayout = (type: CType): string | undefined => {
  const copiedWitness = witnessStorage(type);
  return copiedWitness === undefined ? undefined : `(LUMO_ALIGN_CONSTANT(sizeof(LumoEnv) + sizeof(LumoField)) + ${copiedWitness} + LUMO_ALIGN_CONSTANT(sizeof(${type.native})))`;
};

export interface CField { readonly name: string; readonly type: CType; readonly tag?: string }
export interface CEffect { readonly position?: number; readonly name: string; readonly key: string; readonly capability: string; readonly field: string; readonly arguments: readonly Type[] }
export interface CSignature {
  readonly parameters: readonly CType[];
  readonly types: readonly TypeParameter[];
  readonly effects: readonly CEffect[];
  readonly evidence: string;
  readonly result: CType;
  readonly aborts: boolean;
}
export interface CType {
  readonly key: string;
  readonly source: Type;
  readonly kind: "plain" | "pointer" | "generic" | "tuple" | "sum" | "closure" | "handler" | "bundle";
  readonly native?: string;
  readonly witness?: string;
  readonly fields: readonly CField[];
  readonly signature?: CSignature;
  readonly required?: string;
  readonly requirements?: readonly CEffect[];
}
export interface CTypes {
  readonly aliases: Aliases;
  readonly capabilities: Capabilities;
  // The width the target gives usize and isize.
  readonly pointerWidth: PointerWidth;
  readonly declarations: readonly string[];
  readonly declare: (...declarations: readonly string[]) => void;
  readonly lower: (type: Type) => CType;
  readonly expand: (type: Type) => Type;
  readonly effect: (effect: EffectReference) => CEffect;
  readonly cap: (name: string, args?: readonly Type[]) => CType;
  readonly fresh: (prefix: string) => string;
  readonly tag: (tag: string) => number;
}

