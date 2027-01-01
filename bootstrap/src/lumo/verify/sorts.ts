/* oxlint-disable typescript/prefer-readonly-parameter-types -- a proof fills in the frames, facts and sorts it is given */
// The solver's sorts of Lumo types: Bool and integers are its own, an enum, struct or tuple is a data type, and every
// Other type is opaque.
import type { DataDeclaration, Sort, Variant } from "#src/lumo/solver/syntax.ts";
import type { EnumDefinition, Type } from "#src/lumo/typing/types.ts";
import { substitute } from "#src/lumo/typing/types.ts";

const boolSort: Sort = { kind: "bool" };
const intSort: Sort = { kind: "int" };

const isBool = (definition: Readonly<EnumDefinition>): boolean => definition.module === "core" && definition.name === "Bool";

// oxlint-disable-next-line no-use-before-define -- a type key holds type keys
const listed = (types: readonly Type[]): string => types.map((type) => typeKey(type)).join(",");

// A type as text that tells it apart from every other.
const typeKey = (type: Type): string => {
  switch (type.kind) {
    case "integer": case "float": case "primitive": case "parameter": { return type.name; }
    case "unit": { return "()"; }
    case "never": { return "!"; }
    case "tuple": { return `(${listed(type.elements)})`; }
    case "enum": { return `${type.definition.module ?? ""}.${type.definition.name}[${listed(type.arguments)}]`; }
    // oxlint-disable-next-line no-use-before-define -- a type key holds type keys
    case "capability": case "box": case "function": { return computationKey(type); }
    default: { const exhaustive: never = type; return exhaustive; }
  }
};

const computationKey = (type: Extract<Type, { readonly kind: "capability" | "box" | "function" }>): string => {
  if (type.kind === "capability") { return `cap ${type.definition.name}[${listed(type.arguments)}]`; }
  return type.kind === "box" ? `box ${typeKey(type.type)}` : `fn(${type.parameters.map((parameter, index) => `${type.modes?.[index] ?? ""} ${typeKey(parameter)}`).join(",")}):${typeKey(type.result)}`;
};

// A declared variant before its fields have sorts.
interface Shape { readonly name: string; readonly fields: readonly { readonly name: string; readonly type: Type }[] }

const enumShapes = ({ definition, arguments: given }: Extract<Type, { readonly kind: "enum" }>): readonly Shape[] => {
  const replacements = new Map(definition.typeParameters.map((parameter, index) => [parameter, given[index]]));
  return definition.variants.map((variant) => ({ name: variant.name, fields: variant.fields.map((field, index) => ({ name: field.name ?? String(index), type: substitute(field.type, replacements) })) }));
};

// The data types the terms of one module's proofs use, each declared when first met.
class Sorts {
  private readonly declared = new Map<string, Variant[]>();

  public datas(): readonly DataDeclaration[] {
    return [...this.declared].map(([name, variants]) => ({ name, variants }));
  }

  public of(type: Type): Sort {
    switch (type.kind) {
      case "integer": { return intSort; }
      case "enum": { return this.enum(type); }
      case "unit": { return this.data("()", () => [{ name: "()", fields: [] }]); }
      case "never": { return this.data("!", () => []); }
      case "tuple": { return this.data(typeKey(type), () => [{ name: "tuple", fields: type.elements.map((element, index) => ({ name: String(index), type: element })) }]); }
      case "float": case "primitive": case "parameter": case "capability": case "box": case "function": { return { kind: "opaque", name: typeKey(type) }; }
      default: { const exhaustive: never = type; return exhaustive; }
    }
  }

  public variants(data: string): number { return this.declared.get(data)?.length ?? 0; }

  // The name of a declared variant's field.
  public field(data: string, variant: string, index: number): string {
    return this.declared.get(data)?.find((found) => found.name === variant)?.fields[index]?.name ?? String(index);
  }

  // What a type the target gives holds is not known to a proof.
  private enum(type: Extract<Type, { readonly kind: "enum" }>): Sort {
    if (type.definition.target !== undefined) { return { kind: "opaque", name: typeKey(type) }; }
    return isBool(type.definition) ? boolSort : this.data(typeKey(type), () => enumShapes(type));
  }

  private data(name: string, variants: () => readonly Shape[]): Sort {
    if (!this.declared.has(name)) {
      const found: Variant[] = [];
      // Declared before its fields' sorts, which may be this one.
      this.declared.set(name, found);
      found.push(...variants().map((variant) => ({ name: variant.name, fields: variant.fields.map((field) => ({ name: field.name, sort: this.of(field.type) })) })));
    }
    return { kind: "data", name };
  }
}

export { boolSort, intSort, isBool, Sorts, typeKey };
