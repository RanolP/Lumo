import type { Capture, Cases, EffectReference, Loc, Type } from "#src/syntax.ts";
import type { EnumDefinition, FunctionType, Type as LumoType } from "#src/lumo/typing/types.ts";
import { bug, fail } from "#src/diagnostic.ts";
import { dispatch, made } from "#src/syntax.ts";
import { floatEffects, isFloatName } from "#src/types/floats.ts";
import type { CellFacts } from "#src/lumo/lowering/cells.ts";
import { integerCasts } from "#src/types/integers.ts";
import { reaches } from "#src/lumo/lowering/cells.ts";
import { substitute } from "#src/lumo/typing/types.ts";
import { threaded } from "#src/lumo/lowering/threaded-types.ts";

type EnumType = Extract<LumoType, { readonly kind: "enum" }>;
type EnumLowering = (type: EnumType, loc: Loc) => Type;

// The number types of the program being lowered, whose instances of the implicit caps a function value may perform.
// Integer types have no bound, so the linker collects the ones a program names and sets them while it lowers.
const program: { integers: readonly string[]; floats: readonly string[] } = { integers: [], floats: [] };

// The arithmetic caps, such as IntAdd[Self, R, O], take the integer type three times; Compare[Self] once.
const additionArguments = 3;
const integerInstances = (capability: string, arity: number): readonly EffectReference[] => program.integers.map((name) => ({ kind: "capability", capability, args: Array.from({ length: arity }, (): Type => made({ kind: "name", name, args: [] })) }));
// The float caps core's float impls perform, at each float type of the program, but FloatText, which may run out of memory.
const floatInstances = (): readonly EffectReference[] => program.floats.flatMap((name) => floatEffects(name, program).map(({ capability, args }) => ({ kind: "capability", capability, args: args.map((item): Type => made({ kind: "name", name: item, args: [] })) })));
// The implicit caps core's integer impls of Add, Sub, Mul, Div and Rem perform.
const arithmeticCapabilities = ["IntAdd", "IntSub", "IntMul", "IntDiv", "IntRem"];
// IntCast[S, T] for each pair of distinct integer types of the program.
const castInstances = (): readonly EffectReference[] => integerCasts(program.integers).map((pair) => ({ kind: "capability", capability: "IntCast", args: pair.map((name): Type => made({ kind: "name", name, args: [] })) }));

// A mu binder: l, then l1, l2 and so on. LTIR identifiers are letters, digits and `_`.
const binderName = (index: number): string => index === 0 ? "l" : `l${index}`;

/**
 * Runs a lowering whose function types perform the implicit caps at the given number types only.
 * @param {readonly string[]} names The program's number types.
 * @param {() => Result} lower The lowering.
 * @returns {Result} What lower returns.
 */
export const withNumbers = <Result>(names: readonly string[], lower: () => Result): Result => {
  const outer = { ...program };
  Object.assign(program, { integers: names.filter((name) => !isFloatName(name)), floats: names.filter((name) => isFloatName(name)) });
  try { return lower(); } finally { Object.assign(program, outer); }
};
export const variantTag = (moduleName: string, enumName: string, variantName: string): string => `${moduleName}#${enumName}.${variantName}`;
// An enum's LTIR type name, and its tags, which name the module that declares it.
export const enumName = (definition: EnumDefinition): string => definition.global ?? definition.name;
// A variant with a discriminant spells it at the end of its tag: after `=` when the enum writes its values, as
// `m#Ordering.less=-1`, `m#Switch.on=true` or `m#Color.red="red"`, and after `~` when it writes none, as `m#Kind.word~0`.
// LTIR gives a tag that ends in either integer that integer.
export const enumTag = (definition: EnumDefinition, variantName: string, moduleName: string): string => {
  const tag = variantTag(definition.module ?? moduleName, definition.name, variantName);
  const variant = definition.variants.find((item) => item.name === variantName);
  const discriminant = variant?.discriminant;
  if (discriminant === undefined) { return tag; }
  return `${tag}${variant?.implicit === true ? "~" : "="}${typeof discriminant === "string" ? JSON.stringify(discriminant) : discriminant}`;
};

// The implicit cap a heap cell is built from, whose requirement binds the capability variable of its name (ltir.typ 셀 할당).
export const allocEffect: EffectReference = ({ kind: "capability", capability: "Alloc" });

// The implicit caps a function value may perform, and the Alloc it may build cells from. Size integers keep their own
// Instances: LTIR leaves their width to the target.
export const runtimeEffects = (): readonly EffectReference[] => [...arithmeticCapabilities.flatMap((capability) => integerInstances(capability, additionArguments)), { kind: "capability", capability: "Trap" }, ...integerInstances("Compare", 1), ...castInstances(), ...floatInstances(), allocEffect];

// A type lowered at captures places them on the enums that hold a cell, which `cells` tells.
export const lowerType = (source: LumoType, loc: Loc, options: { readonly captures?: readonly Capture[]; readonly cells?: CellFacts; readonly enums?: EnumLowering } = {}): Type => {
  const { captures = [], cells, enums } = options;
  const functionType = (written: FunctionType, boxed = false): Type => {
    const signature = threaded(written);
    if (signature.effects.length > 0) { return fail(loc, "effect lowering is not yet supported"); }
    // An fn parameter's captures are those of the box it returns.
    const body: Type = made({ kind: "function", aborts: false, effects: boxed ? [] : runtimeEffects(), parameters: signature.parameters.map((type) => ({ type: lowerType(type, loc, { enums }) })), result: made({ kind: "return", value: lowerType(signature.result, loc, { enums, ...boxed ? {} : { captures, cells } }) }) });
    return signature.typeParameters.length === 0 ? body : made({ kind: "forall", parameters: signature.typeParameters, body });
  };
  const cases: Cases<LumoType, Type> = {
    tuple: (type) => made({ kind: "tuple", items: type.elements.map((element) => lowerType(element, loc, options)) }),
    unit: () => made({ kind: "tuple", items: [] }),
    never: () => made({ kind: "name", name: "!", args: [] }),
    float: (type) => made({ kind: "name", name: type.name, args: [] }),
    integer: (type) => made({ kind: "name", name: type.name, args: [] }),
    primitive: (type) => made({ kind: "name", name: type.name, args: [] }),
    parameter: (type) => made({ kind: "name", name: type.name, args: [] }),
    enum: (type) => enums?.(type, loc) ?? made({ kind: "name", name: enumName(type.definition), args: type.arguments.map((argument) => lowerType(argument, loc, { enums })), ...(captures.length === 0 || !(cells ?? bug(loc, "captures are lowered without cells")).containsCell(type) ? {} : { captures }) }),
    box: (type) => made({ kind: "thunk", aborts: false, effects: [], captures, computation: functionType(type.type, true) }),
    function: (type) => functionType(type),
    capability: (type) => fail(loc, `cap ${type.definition.name} is an effect, not a value type`),
  };
  return dispatch(source, cases);
};

export const lowerEnum = (definition: EnumDefinition, moduleName: string, options: { readonly reserved?: readonly string[] } = {}): Type => {
  const { reserved = [] } = options;
  const enumBody = (type: EnumType, lower: EnumLowering): Type => {
    const replacements = new Map(type.definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
    const items = type.definition.variants.map((variant): Type => {
      // Every variant's tag carries all the type's arguments, so the type's identity holds them even where no field does.
      const args = type.arguments.map((argument) => lowerType(argument, variant.loc, { enums: lower }));
      const tag: Type = made({ kind: "tag", value: enumTag(type.definition, variant.name, moduleName), ...(args.length === 0 ? {} : { args }) });
      if (variant.fields.length === 0) { return tag; }
      const fields = variant.fields.map((field) => lowerType(substitute(field.type, replacements), field.loc, { enums: lower }));
      // A named variant's fields keep their names; positional ones are known by their place. A priv field is marked.
      return made({ kind: "tuple", items: [tag, ...fields], ...variant.style === "namedFields" ? { labels: [undefined, ...variant.fields.map((field) => field.name)] } : {}, ...variant.fields.some((field) => field.priv) ? { hidden: [false, ...variant.fields.map((field) => field.priv)] } : {} });
    });
    return items.length === 1 ? items[0] : made({ kind: "union", items });
  };
  const expand = (type: EnumType, path: Readonly<ReadonlyMap<EnumDefinition, string>>): Type => {
    const name = path.get(type.definition);
    if (name !== undefined) { return made({ kind: "name", name, args: [] }); }
    const used = new Set([...reserved, ...path.values(), ...type.definition.typeParameters.map((parameter) => parameter.name), ...[...path.keys()].map((item) => item.name)]);
    const fresh = (index: number): string => used.has(binderName(index)) ? fresh(index + 1) : binderName(index);
    const binder = fresh(0);
    const nested = new Map([...path, [type.definition, binder]]);
    // A type named here keeps its arguments lowered the same way, so a type met again inside them is its binder: keying
    // Child, whose Vec[Child] names Child again through Vec's tag, would otherwise expand without end.
    const lower = (field: EnumType, loc: Loc): Type => field.definition.name >= definition.name && reaches(field.definition, definition)
      ? expand(field, nested)
      : made({ kind: "name", name: enumName(field.definition), args: field.arguments.map((argument) => lowerType(argument, loc, { enums: lower })) });
    const body = enumBody(type, lower);
    return reaches(type.definition, type.definition) ? made({ kind: "mu", name: binder, body }) : body;
  };
  return expand({ kind: "enum", definition, arguments: definition.typeParameters }, new Map());
};
