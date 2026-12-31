import type { EnumDefinition, Type, TypeParameter } from "#src/lumo/typing/types.ts";
import { unreachable } from "#src/diagnostic.ts";

interface Fields { readonly cell: boolean; readonly parameters: Readonly<ReadonlySet<TypeParameter>> }

const references = (type: Type): readonly EnumDefinition[] => {
  switch (type.kind) {
    case "tuple": { return type.elements.flatMap(references); }
    case "enum": { return [type.definition, ...type.arguments.flatMap(references)]; }
    case "box": { return references(type.type); }
    case "function": { return [...type.parameters.flatMap(references), ...references(type.result)]; }
    case "integer": case "float": case "primitive": case "unit": case "never": case "parameter": case "capability": { return []; }
    default: { return unreachable(type); }
  }
};

const reaches = (definition: EnumDefinition, target: EnumDefinition, visited: Readonly<ReadonlySet<EnumDefinition>> = new Set()): boolean => {
  if (visited.has(definition)) { return false; }
  const nested = new Set([...visited, definition]);
  return definition.variants.some((variant) => variant.fields.some((field) => references(field.type).some((next) => next === target || reaches(next, target, nested))));
};

// What the module being lowered knows of its enums' cells: whether an enum reaches itself through its fields, decided once
// For each enum the lowering meets, and from that whether a value of a type holds a heap cell.
const Cells = class {
  private readonly recursive = new Map<EnumDefinition, boolean>();
  private readonly fields = new Map<EnumDefinition, Fields>();
  // Whether an enum reaches itself through its fields: its values with fields are heap cells.
  public isRecursive(definition: EnumDefinition): boolean {
    const known = this.recursive.get(definition);
    if (known !== undefined) { return known; }
    const recursive = reaches(definition, definition);
    this.recursive.set(definition, recursive);
    return recursive;
  }
  // Whether a value of the type holds a heap cell: a box, or a value of a recursive enum. Such a value captures what it
  // Was built with, and the Alloc that built it (ltir.typ 셀 할당). An enum holds what its fields hold, and what the
  // Arguments hold that a field has: the inner Option of Option[Option[List]] holds a List as the outer one does.
  public containsCell(type: Type): boolean {
    switch (type.kind) {
      case "tuple": { return type.elements.some((element) => this.containsCell(element)); }
      case "box": { return true; }
      case "enum": {
        if (this.isRecursive(type.definition)) { return true; }
        const { cell, parameters } = this.fieldsOf(type.definition);
        return cell || type.definition.typeParameters.some((parameter, index) => parameters.has(parameter) && index < type.arguments.length && this.containsCell(type.arguments[index]));
      }
      case "parameter": case "function": case "integer": case "float": case "primitive": case "unit": case "never": case "capability": { return false; }
      default: { return unreachable(type); }
    }
  }
  // A parameter holds a cell when its type does or, for a fn parameter, when what it returns does; each takes a capture variable.
  public holdsCell(type: Type): boolean { return this.containsCell(type) || (type.kind === "function" && this.containsCell(type.result)); }
  // What the fields of an enum that does not reach itself hold: a cell whatever its arguments are, or a type parameter's.
  private fieldsOf(definition: EnumDefinition): Fields {
    const known = this.fields.get(definition);
    if (known !== undefined) { return known; }
    const types = definition.variants.flatMap((variant) => variant.fields.map((field) => field.type));
    const fields = { cell: types.some((type) => this.containsCell(type)), parameters: new Set(types.flatMap((type) => this.parametersIn(type))) };
    this.fields.set(definition, fields);
    return fields;
  }
  private parametersIn(type: Type): readonly TypeParameter[] {
    if (type.kind === "parameter") { return [type]; }
    if (type.kind === "tuple") { return type.elements.flatMap((element) => this.parametersIn(element)); }
    if (type.kind !== "enum" || this.isRecursive(type.definition)) { return []; }
    const { parameters } = this.fieldsOf(type.definition);
    return type.definition.typeParameters.flatMap((parameter, index) => parameters.has(parameter) && index < type.arguments.length ? this.parametersIn(type.arguments[index]) : []);
  }
};
type CellFacts = Readonly<InstanceType<typeof Cells>>;

export { Cells, reaches };
export type { CellFacts };
