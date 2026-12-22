import type { Pattern, Program, Type } from "#src/lipir/syntax.ts";
import { declared, expand, unfold } from "#src/lipir/types.ts";
import type { Declared } from "#src/lipir/types.ts";
import { readVariantTag, unitValue } from "#src/types/variant-tags.ts";

// How JavaScript holds the values of the program's enums (lipir.typ 백엔드), as their declarations write them: a variant
// Alone is its name, or the value it stands for; a variant with fields is `{ name: { field: value } }`, a field without a
// Name keyed by its place; a struct is the object of its fields. Every other record is an array.

type Record_ = Extract<Type, { readonly kind: "record" }>;

const identifier = /^[A-Za-z_$][\w$]*$/u;
const index = /^(?:0|[1-9][0-9]*)$/u;

const member = (key: string): string => {
  if (identifier.test(key)) { return `.${key}`; }
  return index.test(key) ? `[${key}]` : `[${JSON.stringify(key)}]`;
};

// A `__proto__` written plain in an object literal sets the prototype instead of a property.
const property = (key: string): string => {
  if (key === "__proto__") { return `[${JSON.stringify(key)}]`; }
  return identifier.test(key) || index.test(key) ? key : JSON.stringify(key);
};

const parts = (type: Type): readonly Type[] => {
  switch (type.kind) {
    case "record": case "union": { return type.items; }
    case "cell": case "forall": { return [type.body]; }
    case "keyed": { return type.entries.map((entry) => entry.type); }
    case "fn": { return [...type.parameters, type.result]; }
    default: { return []; }
  }
};

// The tag of the variant a record type holds.
const headTag = (type: Type): string | undefined => {
  const first = type.kind === "record" ? type.items.at(0) : undefined;
  return first?.kind === "tag" ? first.value : undefined;
};

const access = (operand: string, path: readonly string[]): string => `${operand}${path.map((key) => member(key)).join("")}`;

class JavaScriptLayout {
  private readonly declarations: Declared;
  private readonly labels = new Map<string, readonly (string | undefined)[]>();
  // A struct is the enum of one variant named as its type (lumo.typ, struct).
  private readonly structs = new Set<string>();

  public constructor(program: Readonly<Program>) {
    this.declarations = declared(program);
    for (const { body } of program.types) {
      const whole = body.kind === "cell" ? body.body : body;
      const tag = whole.kind === "tag" ? whole.value : headTag(whole);
      const read = tag === undefined ? undefined : readVariantTag(tag);
      if (tag !== undefined && read !== undefined && read.enumName === read.variant) { this.structs.add(tag); }
      this.collect(body);
    }
  }

  public isStruct(tag: string): boolean {
    return this.structs.has(tag);
  }

  public static key(tag: string): string {
    return readVariantTag(tag)?.variant ?? tag;
  }

  // The JavaScript of a tag used alone.
  public value(tag: string): string {
    return this.structs.has(tag) ? "({})" : JSON.stringify(unitValue(tag));
  }

  // The TypeScript type of a tag used alone.
  public valueType(tag: string): string {
    return this.structs.has(tag) ? "Record<string, never>" : JSON.stringify(unitValue(tag));
  }

  // Whether a value is the variant of the tag: an object, or a value standing for a variant alone.
  public is(operand: string, tag: string): string {
    if (this.structs.has(tag)) { return `typeof ${operand} === "object"`; }
    return `${operand} === ${this.value(tag)}`;
  }

  // Whether a value is the object of the variant with fields.
  public holds(operand: string, tag: string): string {
    return this.structs.has(tag) ? `typeof ${operand} === "object"` : `typeof ${operand} === "object" && ${JSON.stringify(JavaScriptLayout.key(tag))} in ${operand}`;
  }

  // The keys from a variant's object to its record's item at `position`, which is past the tag.
  public path(tag: string, position: number): readonly string[] {
    const label = this.labels.get(tag)?.[position] ?? String(position - 1);
    return this.structs.has(tag) ? [label] : [JavaScriptLayout.key(tag), label];
  }

  // Item `position` of the record held in `operand`, whose tag is `tag` when it is a variant.
  public item(operand: string, tag: string | undefined, position: number): string {
    if (tag === undefined) { return `${operand}[${position}]`; }
    return position === 0 ? this.value(tag) : access(operand, this.path(tag, position));
  }

  // A record of the items: a variant's object, which leaves its tag out, or an array.
  public record(tag: string | undefined, items: readonly string[]): string {
    if (tag === undefined) { return `[${items.join(", ")}]`; }
    const fields = items.slice(1).map((item, at) => `${property(this.path(tag, at + 1).at(-1) ?? "")}: ${item}`).join(", ");
    const object = fields === "" ? "{}" : `{ ${fields} }`;
    return this.structs.has(tag) ? `(${object})` : `({ ${property(JavaScriptLayout.key(tag))}: ${object} })`;
  }

  // The TypeScript type of the same.
  public recordType(tag: string | undefined, items: readonly string[]): string {
    if (tag === undefined) { return `[${items.join(", ")}]`; }
    const fields = items.slice(1).map((item, at) => `${property(this.path(tag, at + 1).at(-1) ?? "")}: ${item}`).join("; ");
    const object = fields === "" ? "{}" : `{ ${fields} }`;
    return this.structs.has(tag) ? object : `{ ${property(JavaScriptLayout.key(tag))}: ${object} }`;
  }

  // What a value of a type may be: the alternatives of its unions, through names and cells.
  public shapes(type: Type): readonly Type[] {
    const expanded = expand(this.declarations, type);
    if (expanded.kind === "cell") { return this.shapes(unfold(expanded)); }
    return expanded.kind === "union" ? expanded.items.flatMap((item) => this.shapes(item)) : [expanded];
  }

  public isString(type: Type): boolean {
    const expanded = expand(this.declarations, type);
    return expanded.kind === "builtin" && expanded.name === "String";
  }

  // The record a record pattern matches in a value of a type: a variant's, when the pattern tests its tag, or else a
  // Tuple's, whose items may still be tested.
  public matched(type: Type, pattern: Extract<Pattern, { readonly kind: "record" }>): { readonly tag: string | undefined; readonly items: readonly Type[] } {
    const records = this.shapes(type).filter((item): item is Record_ => item.kind === "record" && item.items.length === pattern.items.length);
    const first = pattern.items.at(0);
    const variant = first?.kind === "tag" ? records.find((item) => headTag(item) === first.value) : undefined;
    const found = variant ?? records.find((item) => headTag(item) === undefined) ?? records.at(0);
    if (found === undefined) { throw new Error("internal error: a JavaScript pattern no record of its type matches"); }
    return { tag: headTag(found), items: found.items };
  }

  private collect(type: Type): void {
    const tag = headTag(type);
    if (tag !== undefined && type.kind === "record" && type.labels !== undefined) { this.labels.set(tag, type.labels); }
    for (const part of parts(type)) { this.collect(part); }
  }
}

export { JavaScriptLayout, access, headTag, member };
