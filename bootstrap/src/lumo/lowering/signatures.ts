import type { Cases, EffectReference, Loc, Type } from "#src/syntax.ts";
import type { EnumDefinition, FunctionType, Type as LumoType } from "#src/lumo/typing/types.ts";
import { fail, unreachable } from "#src/diagnostic.ts";
import { integerNames, substitute } from "#src/lumo/typing/types.ts";
import { containsBox } from "#src/lumo/lowering/captures.ts";
import { dispatch } from "#src/syntax.ts";

type EnumType = Extract<LumoType, { readonly kind: "enum" }>;
type EnumLowering = (type: EnumType, loc: Loc) => Type;

const references = (type: LumoType): readonly EnumDefinition[] => {
  switch (type.kind) {
    case "tuple": { return type.elements.flatMap(references); }
    case "enum": { return [type.definition, ...type.arguments.flatMap(references)]; }
    case "box": { return references(type.type); }
    case "function": { return [...type.parameters.flatMap(references), ...references(type.result)]; }
    case "integer": case "primitive": case "unit": case "never": case "parameter": case "capability": { return []; }
    default: { return unreachable(type); }
  }
};
// Add[Self, R, O] and Sub[Self, R, O] take the integer type three times; Compare[Self] once.
const additionArguments = 3;
const integerInstances = (capability: string, arity: number, loc: Loc): readonly EffectReference[] => integerNames.map((name) => ({ kind: "capability", loc, capability, args: Array.from({ length: arity }, (): Type => ({ kind: "name", loc, name, args: [] })) }));
const reaches = (definition: EnumDefinition, target: EnumDefinition, visited: Readonly<ReadonlySet<EnumDefinition>> = new Set()): boolean => {
  if (visited.has(definition)) { return false; }
  const nested = new Set([...visited, definition]);
  return definition.variants.some((variant) => variant.fields.some((field) => references(field.type).some((next) => next === target || reaches(next, target, nested))));
};

// The implicit cap and operation each arithmetic operator performs.
export const arithmeticCapabilities = { "+": { capability: "Add", operation: "trapping_add" }, "-": { capability: "Sub", operation: "trapping_sub" } } as const;

export const variantTag = (moduleName: string, enumName: string, variantName: string): string => `${moduleName}#${enumName}.${variantName}`;
// An enum's LTIR type name, and its tags, which name the module that declares it.
export const enumName = (definition: EnumDefinition): string => definition.global ?? definition.name;
// A variant with a discriminant spells it at the end of its tag, `m#Ordering.less=-1`, which LTIR gives that integer.
export const enumTag = (definition: EnumDefinition, variantName: string, moduleName: string): string => {
  const tag = variantTag(definition.module ?? moduleName, definition.name, variantName);
  const discriminant = definition.variants.find((variant) => variant.name === variantName)?.discriminant;
  return discriminant === undefined ? tag : `${tag}=${discriminant}`;
};

// The implicit caps a function value may perform. Size integers keep their own instances: LTIR leaves their width to the target.
export const runtimeEffects = (loc: Loc): readonly EffectReference[] => [...integerInstances("Add", additionArguments, loc), ...integerInstances("Sub", additionArguments, loc), { kind: "capability", loc, capability: "Trap" }, ...integerInstances("Compare", 1, loc)];

export const lowerType = (source: LumoType, loc: Loc, options: { readonly captures?: readonly string[]; readonly enums?: EnumLowering } = {}): Type => {
  const { captures = [], enums } = options;
  const functionType = (signature: FunctionType, boxed = false): Type => {
    if (signature.effects.length > 0) { return fail(loc, "effect lowering is not yet supported"); }
    // An fn parameter's captures are those of the box it returns.
    const body: Type = { kind: "function", loc, aborts: false, effects: boxed ? [] : runtimeEffects(loc), parameters: signature.parameters.map((type) => lowerType(type, loc, { enums })), result: { kind: "return", loc, value: lowerType(signature.result, loc, { enums, ...boxed ? {} : { captures } }) } };
    return signature.typeParameters.length === 0 ? body : { kind: "forall", loc, parameters: signature.typeParameters, body };
  };
  const cases: Cases<LumoType, Type> = {
    tuple: (type) => ({ kind: "tuple", loc, items: type.elements.map((element) => lowerType(element, loc, options)) }),
    unit: () => ({ kind: "tuple", loc, items: [] }),
    never: () => ({ kind: "name", loc, name: "!", args: [] }),
    integer: (type) => ({ kind: "name", loc, name: type.name, args: [] }),
    primitive: (type) => ({ kind: "name", loc, name: type.name, args: [] }),
    parameter: (type) => ({ kind: "name", loc, name: type.name, args: [] }),
    enum: (type) => enums?.(type, loc) ?? ({ kind: "name", loc, name: enumName(type.definition), args: type.arguments.map((argument) => lowerType(argument, loc, { enums })), ...(captures.length === 0 || !containsBox(type) ? {} : { captures }) }),
    box: (type) => ({ kind: "thunk", loc, aborts: false, effects: [], captures, computation: functionType(type.type, true) }),
    function: (type) => functionType(type),
    capability: (type) => fail(loc, `cap ${type.definition.name} is an effect, not a value type`),
  };
  return dispatch(source, cases);
};

export const isRecursive = (definition: EnumDefinition): boolean => reaches(definition, definition);

export const lowerEnum = (definition: EnumDefinition, moduleName: string, options: { readonly reserved?: readonly string[] } = {}): Type => {
  const { reserved = [] } = options;
  const enumBody = (type: EnumType, lower: EnumLowering): Type => {
    const replacements = new Map(type.definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
    const items = type.definition.variants.map((variant): Type => {
      const tag: Type = { kind: "tag", loc: variant.loc, value: enumTag(type.definition, variant.name, moduleName) };
      return variant.fields.length === 0 ? tag : { kind: "tuple", loc: variant.loc, items: [tag, ...variant.fields.map((field) => lowerType(substitute(field.type, replacements), field.loc, { enums: lower }))] };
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
    const body = enumBody(type, (field, loc) => field.definition.name >= definition.name && reaches(field.definition, definition) ? expand(field, nested) : lowerType(field, loc));
    return reaches(type.definition, type.definition) ? { kind: "mu", loc: type.definition.loc, name: binder, body } : body;
  };
  return expand({ kind: "enum", definition, arguments: definition.typeParameters }, new Map());
};
