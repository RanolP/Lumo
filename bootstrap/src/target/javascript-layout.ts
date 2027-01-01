import type { Pattern, Program, Type } from "#src/lipir/syntax.ts";
import { declared, expand, unfold } from "#src/lipir/types.ts";
import { readVariantTag, unitValue } from "#src/types/variant-tags.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import type { Declared } from "#src/lipir/types.ts";
import { targetTypeName } from "#src/types/target-types.ts";

// How JavaScript holds the values of the program's enums (lipir.typ 백엔드), as their declarations write them. A variant
// Whose enum writes its value is that value. Every other value of an enum or a struct is an instance of a class: a variant
// Is `{ name: { field: value } }`, one without fields `{ name: {} }`, which every use shares, a field without a name keyed
// By its place; a struct is the object of its fields, a priv field's key after a `$`, which no method is named with. Every
// Other record is an array, as is one of a handwritten tag such as `ok`, which no enum declares.

type Record_ = Extract<Type, { readonly kind: "record" }>;

// A class of the file: its fields, one of a variant the variant's name, and the enum class a variant's extends.
interface Class { readonly name: string; readonly base?: string; readonly fields: readonly string[]; readonly empty?: boolean }

const identifier = /^[A-Za-z_$][\w$]*$/u;
const index = /^(?:0|[1-9][0-9]*)$/u;

// In brackets, which TypeScript also reads on a value it narrowed to never, as a dot would not.
const member = (key: string): string => index.test(key) ? `[${key}]` : `[${JSON.stringify(key)}]`;

// A `__proto__` written plain in an object literal sets the prototype instead of a property.
const property = (key: string): string => {
  if (key === "__proto__") { return `[${JSON.stringify(key)}]`; }
  return identifier.test(key) || index.test(key) ? key : JSON.stringify(key);
};

// `this[key] = value`, but a `__proto__` set so would set the prototype.
const assign = (key: string, value: string): string => key === "__proto__"
  ? `Object.defineProperty(this, ${JSON.stringify(key)}, { configurable: true, enumerable: true, writable: true, value: ${value} });`
  : `this${member(key)} = ${value};`;

// A class whose constructor takes its fields, each of the type it is given. A variant's takes its one object of fields.
const declaration = ({ name, base, fields, empty }: Readonly<Class>, annotate: Annotation): string => {
  const types = fields.map((_field, at) => `Field${at}`);
  const generic = annotate(() => fields.length === 0 ? "" : `<${types.join(", ")}>`);
  const extended = base === undefined ? "" : ` extends ${base}`;
  // TypeScript gives a class no index signature, which the type of a struct without fields has.
  if (fields.length === 0) { return `class ${name}${extended} {${empty === true ? annotate(() => " [key: string]: never; ") : ""}}\n`; }
  const members = annotate(() => fields.map((field, at) => `declare ${property(field)}: ${types[at]}; `).join(""));
  const parameters = fields.map((_field, at) => `$ltir_field${at}${annotate(() => `: ${types[at]}`)}`).join(", ");
  const assigned = fields.map((field, at) => assign(field, `$ltir_field${at}`)).join(" ");
  return `class ${name}${generic}${extended} { ${members}constructor(${parameters}) { ${base === undefined ? "" : "super(); "}${assigned} } }\n`;
};

// The types a declared type is made of.
const parts = (type: Type): readonly Type[] => {
  if (type.kind === "record" || type.kind === "union") { return type.items; }
  if (type.kind === "cell" || type.kind === "forall") { return [type.body]; }
  if (type.kind === "keyed") { return type.entries.map((entry) => entry.type); }
  return type.kind === "fn" ? [...type.parameters, type.result] : [];
};

// Whether a value stands for the tag: a written value, or a handwritten tag's own spelling.
const primitive = (tag: string): boolean => {
  const read = readVariantTag(tag);
  return read === undefined || read.value !== undefined;
};

// The enum of a variant's tag, as `module#Enum`.
const enumOf = (tag: string): string => `${tag.slice(0, tag.indexOf("#"))}#${readVariantTag(tag)?.enumName ?? ""}`;

// The tag of the variant a record type holds.
const headTag = (type: Type): string | undefined => {
  const first = type.kind === "record" ? type.items.at(0) : undefined;
  return first?.kind === "tag" && readVariantTag(first.value) !== undefined ? first.value : undefined;
};

// The types JavaScript gives core's caps (runtime/arrays.ts): a Vec is the array of its elements and a Bytes a Uint8Array.
const [vecName, bytesName] = [targetTypeName("Array", "Vec"), targetTypeName("ByteArray", "Bytes")];

// The same of a value expression.
const declaredTag = (tag: string): string | undefined => readVariantTag(tag) === undefined ? undefined : tag;

const access = (operand: string, path: readonly string[]): string => `${operand}${path.map((key) => member(key)).join("")}`;

class JavaScriptLayout {
  private readonly declarations: Declared;
  private readonly labels = new Map<string, readonly (string | undefined)[]>();
  // A struct is the enum of one variant named as its type (lumo.typ, struct).
  private readonly structs = new Set<string>();
  // The fields of each variant's record.
  private readonly arity = new Map<string, number>();
  // The classes the file uses: each enum's, which its variants' extend, and a struct's own.
  private readonly classes = new Map<string, Class>();
  private readonly variants = new Map<string, Class>();
  private readonly shared = new Map<string, { readonly name: string; readonly of: string }>();
  private readonly names = new Set<string>();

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

  public static isVec(type: Type): boolean {
    return type.kind === "named" && type.name === vecName;
  }

  public static isBytes(type: Type): boolean {
    return type.kind === "named" && type.name === bytesName;
  }

  // The type of a Vec's elements, where the type still says it.
  public static element(type: Type): Type | undefined {
    return type.kind === "named" ? type.args.at(0) : undefined;
  }

  public isStruct(tag: string): boolean {
    return this.structs.has(tag);
  }

  public static key(tag: string): string {
    return readVariantTag(tag)?.variant ?? tag;
  }

  // The JavaScript of a tag used alone.
  public value(tag: string): string {
    return primitive(tag) ? JSON.stringify(unitValue(tag)) : this.unit(tag);
  }

  // The TypeScript type of a tag used alone.
  public valueType(tag: string): string {
    if (primitive(tag)) { return JSON.stringify(unitValue(tag)); }
    return this.structs.has(tag) ? "Record<string, never>" : `{ ${property(JavaScriptLayout.key(tag))}: Record<string, never> }`;
  }

  // Whether a value is the variant of the tag.
  public is(operand: string, tag: string): string {
    return primitive(tag) ? `${operand} === ${this.value(tag)}` : this.named(operand, tag);
  }

  // Whether a value is the record of the tag: a variant's object, or for a handwritten tag the array of that length.
  public holds(operand: string, tag: string, length: number): string {
    if (readVariantTag(tag) === undefined) { return `Array.isArray(${operand}) && ${operand}.length === ${length} && ${operand}[0] === ${JSON.stringify(tag)}`; }
    return this.named(operand, tag);
  }

  // The class of an enum or struct, by one of its tags.
  public classOf(tag: string): string {
    const key = enumOf(tag);
    const known = this.classes.get(key);
    if (known !== undefined) { return known.name; }
    const name = this.fresh(`$ltir_class_${readVariantTag(tag)?.enumName ?? ""}`);
    const fields = this.structs.has(tag) ? Array.from({ length: this.arity.get(tag) ?? 0 }, (_hole, at) => this.path(tag, at + 1).at(-1) ?? "") : [];
    this.classes.set(key, { name, fields, empty: this.structs.has(tag) && fields.length === 0 });
    return name;
  }

  // The class declarations and shared instances the file uses, each enum's class before its variants'.
  public definitions(annotate: Annotation): string {
    const classes = [...this.classes.values()].map((item) => declaration(item, annotate));
    const variants = [...this.variants.values()].map((item) => declaration(item, annotate));
    const instances = [...this.shared.values()].map(({ name, of }) => `const ${name} = ${of};\n`);
    return [...classes, ...variants, ...instances].join("");
  }

  // The keys from a variant's object to its record's item at `position`, which is past the tag.
  public path(tag: string, position: number): readonly string[] {
    const label = this.labels.get(tag)?.[position] ?? String(position - 1);
    return this.structs.has(tag) ? [label] : [JavaScriptLayout.key(tag), label];
  }

  // Item `position` of the record held in `operand`, whose tag is `tag` when it is a variant.
  public item(operand: string, tag: string | undefined, position: number): string {
    if (tag === undefined) { return `${operand}[${position}]`; }
    if (position !== 0) { return access(operand, this.path(tag, position)); }
    // A record's tag item, which a variant's object leaves out.
    if (primitive(tag)) { return this.value(tag); }
    return this.structs.has(tag) ? "({})" : JSON.stringify(JavaScriptLayout.key(tag));
  }

  // A record of the items: a variant's object, which leaves its tag out, or an array.
  public record(tag: string | undefined, items: readonly string[]): string {
    if (tag === undefined) { return `[${items.join(", ")}]`; }
    const values = items.slice(1);
    if (this.structs.has(tag)) { return values.length === 0 ? this.unit(tag) : `new ${this.classOf(tag)}(${values.join(", ")})`; }
    const fields = values.map((item, at) => `${property(this.path(tag, at + 1).at(-1) ?? "")}: ${item}`).join(", ");
    return `new ${this.variantClass(tag)}(${fields === "" ? "{}" : `{ ${fields} }`})`;
  }

  // The TypeScript type of the same, without the items that are undefined, which the brand stands for.
  public recordType(tag: string | undefined, items: readonly (string | undefined)[], brand?: string): string {
    if (tag === undefined) { return `[${items.join(", ")}]`; }
    const fields = items.slice(1).flatMap((item, at) => item === undefined ? [] : [`${property(this.path(tag, at + 1).at(-1) ?? "")}: ${item}`]).join("; ");
    const shown = fields === "" ? [] : [`{ ${fields} }`];
    const object = [...shown, ...brand === undefined ? [] : [brand]].join(" & ") || "{}";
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

  // A class of an object's one key tells its variant, which a key Object.prototype also has must be its own.
  private named(operand: string, tag: string): string {
    if (this.structs.has(tag)) { return `typeof ${operand} === "object"`; }
    const key = JavaScriptLayout.key(tag);
    const test = key in Object.prototype ? `Object.hasOwn(${operand}, ${JSON.stringify(key)})` : `${JSON.stringify(key)} in ${operand}`;
    return `typeof ${operand} === "object" && ${test}`;
  }

  private variantClass(tag: string): string {
    const key = `${enumOf(tag)}.${JavaScriptLayout.key(tag)}`;
    const known = this.variants.get(key);
    if (known !== undefined) { return known.name; }
    const base = this.classOf(tag);
    const name = this.fresh(`${base}$${JavaScriptLayout.key(tag)}`);
    this.variants.set(key, { name, base, fields: [JavaScriptLayout.key(tag)] });
    return name;
  }

  // The one instance of a variant or struct without fields.
  private unit(tag: string): string {
    const known = this.shared.get(tag);
    if (known !== undefined) { return known.name; }
    const of = this.structs.has(tag) ? `new ${this.classOf(tag)}()` : `new ${this.variantClass(tag)}({})`;
    const name = this.fresh(`$ltir_unit_${readVariantTag(tag)?.enumName ?? ""}_${JavaScriptLayout.key(tag)}`);
    this.shared.set(tag, { name, of });
    return name;
  }

  private fresh(wanted: string): string {
    const spelled = wanted.replaceAll(/[^\p{ID_Continue}$]/gu, "_");
    let name = spelled;
    for (let next = 1; this.names.has(name); next += 1) { name = `${spelled}_${next}`; }
    this.names.add(name);
    return name;
  }

  private collect(type: Type): void {
    const tag = headTag(type);
    if (tag !== undefined && type.kind === "record") {
      this.arity.set(tag, type.items.length - 1);
      const labels = type.labels ?? type.items.map((_item, position) => position === 0 ? undefined : String(position - 1));
      this.labels.set(tag, type.hidden === undefined ? labels : labels.map((label, position) => type.hidden?.[position] === true ? `$${label ?? String(position - 1)}` : label));
    }
    for (const part of parts(type)) { this.collect(part); }
  }
}

export { JavaScriptLayout, access, declaredTag, enumOf, headTag, primitive, property };
