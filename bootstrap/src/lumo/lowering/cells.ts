import type { EnumDefinition, Type, TypeParameter } from "#src/lumo/typing/types.ts";
import { unreachable } from "#src/diagnostic.ts";

// A type parameter of an enum as its type gives it: the argument, and the parameters that argument was written under.
interface Argument { readonly type: Type; readonly scope: Scope }
type Scope = Readonly<ReadonlyMap<TypeParameter, Argument>>;
const unbound: Scope = new Map();
const outside: Readonly<ReadonlySet<EnumDefinition>> = new Set();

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
  // Whether an enum reaches itself through its fields: its values with fields are heap cells.
  public isRecursive(definition: EnumDefinition): boolean {
    const known = this.recursive.get(definition);
    if (known !== undefined) { return known; }
    const recursive = reaches(definition, definition);
    this.recursive.set(definition, recursive);
    return recursive;
  }
  // Whether a value of the type holds a heap cell: a box, or a value of a recursive enum. Such a value captures what it
  // Was built with, and the Alloc that built it (ltir.typ 셀 할당). An enum's field is read at the enum's arguments, each
  // Under the enums around it; an enum met again inside its own fields adds nothing.
  public containsCell(type: Type, scope: Scope = unbound, visited: Readonly<ReadonlySet<EnumDefinition>> = outside): boolean {
    switch (type.kind) {
      case "tuple": { return type.elements.some((element) => this.containsCell(element, scope, visited)); }
      case "box": { return true; }
      case "parameter": { const argument = scope.get(type); return argument !== undefined && this.containsCell(argument.type, argument.scope, visited); }
      case "enum": { return this.isRecursive(type.definition) || !visited.has(type.definition) && this.fieldsContainCell(type, scope, visited); }
      case "function": case "integer": case "float": case "primitive": case "unit": case "never": case "capability": { return false; }
      default: { return unreachable(type); }
    }
  }
  // A parameter holds a cell when its type does or, for a fn parameter, when what it returns does; each takes a capture variable.
  public holdsCell(type: Type): boolean { return this.containsCell(type) || (type.kind === "function" && this.containsCell(type.result)); }
  private fieldsContainCell(type: Extract<Type, { readonly kind: "enum" }>, scope: Scope, visited: Readonly<ReadonlySet<EnumDefinition>>): boolean {
    const { definition } = type;
    const fields: Scope = new Map(definition.typeParameters.slice(0, type.arguments.length).map((parameter, index) => [parameter, { type: type.arguments[index], scope }] as const));
    const nested = new Set([...visited, definition]);
    return definition.variants.some((variant) => variant.fields.some((field) => this.containsCell(field.type, fields, nested)));
  }
};
type CellFacts = Readonly<InstanceType<typeof Cells>>;

export { Cells, reaches };
export type { CellFacts };
