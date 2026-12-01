import type { Cases, EffectReference, Loc, Type } from "#src/syntax.ts";
import type { EnumDefinition, FunctionType, Type as LumoType } from "#src/lumo/typing/types.ts";
import { fail, unreachable } from "#src/diagnostic.ts";
import { integerNames, substitute } from "#src/lumo/typing/types.ts";
import type { PointerWidth } from "#src/lumo/config.ts";
import { containsBox } from "#src/lumo/lowering/captures.ts";
import { defaultPointerWidth } from "#src/lumo/config.ts";
import { dispatch } from "#src/syntax.ts";

type EnumType = Extract<LumoType, { readonly kind: "enum" }>;
type EnumLowering = (type: EnumType, loc: Loc) => Type;

const references = (type: LumoType): readonly EnumDefinition[] => {
  switch (type.kind) {
    case "tuple": { return type.elements.flatMap(references); }
    case "enum": { return [type.definition, ...type.arguments.flatMap(references)]; }
    case "box": { return references(type.type); }
    case "function": { return [...type.parameters.flatMap(references), ...references(type.result)]; }
    case "integer": case "unit": case "parameter": { return []; }
    default: { return unreachable(type); }
  }
};
const reaches = (definition: EnumDefinition, target: EnumDefinition, visited: Readonly<ReadonlySet<EnumDefinition>> = new Set()): boolean => {
  if (visited.has(definition)) { return false; }
  const nested = new Set([...visited, definition]);
  return definition.variants.some((variant) => variant.fields.some((field) => references(field.type).some((next) => next === target || reaches(next, target, nested))));
};
const sizeIntegerNames = { usize: { 32: "u32", 64: "u64" }, isize: { 32: "i32", 64: "i64" } } as const;

export const variantTag = (moduleName: string, enumName: string, variantName: string): string => `${moduleName}#${enumName}.${variantName}`;

export const integerName = <Name extends string>(name: Name, pointerWidth: PointerWidth): Name | (typeof sizeIntegerNames)["usize" | "isize"][PointerWidth] => {
  if (name === "usize") {return sizeIntegerNames.usize[pointerWidth];}
  if (name === "isize") {return sizeIntegerNames.isize[pointerWidth];}
  return name;
};
export const runtimeEffects = (loc: Loc, pointerWidth: PointerWidth = defaultPointerWidth): readonly EffectReference[] => [...[...new Set(integerNames.map((name) => integerName(name, pointerWidth)))].map((name): EffectReference => ({ kind: "capability", loc, capability: "Add", args: [name, name, name].map((integer) => ({ kind: "name", loc, name: integer, args: [] })) })), { kind: "capability", loc, capability: "Trap" }];

export const lowerType = (source: LumoType, loc: Loc, options: { readonly captures?: readonly string[]; readonly enums?: EnumLowering; readonly pointerWidth?: PointerWidth } = {}): Type => {
  const { captures = [], enums, pointerWidth = defaultPointerWidth } = options;
  const functionType = (signature: FunctionType, boxed = false): Type => {
    if (signature.effects.length > 0) { return fail(loc, "effect lowering is not yet supported"); }
    const body: Type = { kind: "function", loc, aborts: false, effects: boxed ? [] : runtimeEffects(loc, pointerWidth), parameters: signature.parameters.map((type) => lowerType(type, loc, { enums, pointerWidth })), result: { kind: "return", loc, value: lowerType(signature.result, loc, { enums, pointerWidth }) } };
    return signature.typeParameters.length === 0 ? body : { kind: "forall", loc, parameters: signature.typeParameters, body };
  };
  const cases: Cases<LumoType, Type> = {
    tuple: (type) => ({ kind: "tuple", loc, items: type.elements.map((element) => lowerType(element, loc, options)) }),
    unit: () => ({ kind: "tuple", loc, items: [] }),
    integer: (type) => ({ kind: "name", loc, name: type.name, args: [], ...type.name === "usize" || type.name === "isize" ? { integerAlias: sizeIntegerNames[type.name][pointerWidth] } : {} }),
    parameter: (type) => ({ kind: "name", loc, name: type.name, args: [] }),
    enum: (type) => enums?.(type, loc) ?? ({ kind: "name", loc, name: type.definition.name, args: type.arguments.map((argument) => lowerType(argument, loc, { enums, pointerWidth })), ...(captures.length === 0 || !containsBox(type) ? {} : { captures }) }),
    box: (type) => ({ kind: "thunk", loc, aborts: false, effects: [], captures, computation: functionType(type.type, true) }),
    function: (type) => functionType(type),
  };
  return dispatch(source, cases);
};

export const isRecursive = (definition: EnumDefinition): boolean => reaches(definition, definition);

export const lowerEnum = (definition: EnumDefinition, moduleName: string, options: { readonly reserved?: readonly string[]; readonly pointerWidth?: PointerWidth } = {}): Type => {
  const { reserved = [], pointerWidth = defaultPointerWidth } = options;
  const enumBody = (type: EnumType, lower: EnumLowering): Type => {
    const replacements = new Map(type.definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
    const items = type.definition.variants.map((variant): Type => {
      const tag: Type = { kind: "tag", loc: variant.loc, value: variantTag(moduleName, type.definition.name, variant.name) };
      return variant.fields.length === 0 ? tag : { kind: "tuple", loc: variant.loc, items: [tag, ...variant.fields.map((field) => lowerType(substitute(field.type, replacements), field.loc, { enums: lower, pointerWidth }))] };
    });
    return items.length === 1 ? items[0] : { kind: "union", loc: type.definition.loc, items };
  };
  const expand = (type: EnumType, path: Readonly<ReadonlyMap<EnumDefinition, string>>): Type => {
    const name = path.get(type.definition);
    if (name !== undefined) { return { kind: "name", loc: type.definition.loc, name, args: [] }; }
    const used = new Set([...reserved, ...path.values(), ...type.definition.typeParameters.map((parameter) => parameter.name), ...[...path.keys()].map((item) => item.name)]);
    const fresh = (candidate: string): string => used.has(candidate) ? fresh(`${candidate}$`) : candidate;
    const binder = fresh("l");
    const nested = new Map([...path, [type.definition, binder]]);
    const body = enumBody(type, (field, loc) => field.definition.name >= definition.name && reaches(field.definition, definition) ? expand(field, nested) : lowerType(field, loc, { pointerWidth }));
    return reaches(type.definition, type.definition) ? { kind: "mu", loc: type.definition.loc, name: binder, body } : body;
  };
  return expand({ kind: "enum", definition, arguments: definition.typeParameters }, new Map());
};
