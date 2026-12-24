import { enumOf, headTag, primitive } from "#src/target/javascript-layout.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import type { JavaScriptLayout } from "#src/target/javascript-layout.ts";
import type { Of } from "#src/lipir/types.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { freeTypeVariables } from "#src/target/javascript-types.ts";
import { readVariantTag } from "#src/types/variant-tags.ts";

// What JavaScript wrote for a value with methods, copied into the module's classes (lipir.typ JS 내보내기), so what comes
// Back has its methods. The copy keeps its own stack, since a value may be deeper than JavaScript's.

const copied = "$ltir_value";
const done = "$ltir_done";

// A field of a record to copy: how it is read, and the function that copies it when it holds a value with methods.
interface Field { readonly read: string; readonly copy: string | undefined }

// A copier gives a value, or the parts to copy before it can build one, which this runs without recursing.
const copyRuntime = (annotate: Annotation): string => `class $ltir_Parts { ${annotate(() => "declare readonly of: readonly any[]; declare readonly build: (done: any[]) => any; declare readonly done: any[]; ")}constructor(of${annotate(() => ": readonly any[]")}, build${annotate(() => ": (done: any[]) => any")}) { this.of = of; this.build = build; this.done = []; } }
const $ltir_copied = (value${annotate(() => ": any")}, copy${annotate(() => ": (value: any) => any")})${annotate(() => ": any")} => { const pending${annotate(() => ": $ltir_Parts[]")} = []; let result = copy(value); for (;;) { if (result instanceof $ltir_Parts) { pending.push(result); } else if (pending.length === 0) { return result; } else { pending[pending.length - 1].done.push(result); } const parts = pending[pending.length - 1]; if (parts.done.length < parts.of.length) { const [part, inner] = parts.of[parts.done.length]; result = inner(part); } else { pending.pop(); result = parts.build(parts.done); } } };
`;
interface Owned { readonly layout: Readonly<JavaScriptLayout>; readonly methods: Readonly<ReadonlySet<string>> }

// Whether a value of the type is one of a type with methods, or holds one.
const holdsMethods = (type: Type, owned: Readonly<Owned>, seen: Readonly<Set<string>> = new Set<string>()): boolean => {
  const key = JSON.stringify(type);
  if (seen.has(key)) { return false; }
  seen.add(key);
  return owned.layout.shapes(type).some((shape) => {
    if (shape.kind === "record") {
      const tag = headTag(shape);
      return tag !== undefined && owned.methods.has(enumOf(tag)) || shape.items.slice(tag === undefined ? 0 : 1).some((item) => holdsMethods(item, owned, seen));
    }
    return shape.kind === "tag" && readVariantTag(shape.value) !== undefined && !primitive(shape.value) && owned.methods.has(enumOf(shape.value));
  });
};

interface Copied extends Owned {
  readonly annotate: Annotation;
  // Whether a field of the type is one an adapter wraps, which no copy goes into.
  readonly adapted: (type: Type) => boolean;
}

class JavaScriptCopies {
  private readonly copied: Copied;
  private readonly copies = new Map<string, { readonly name: string; readonly code: string }>();

  public constructor(boundary: Readonly<Copied>) {
    this.copied = boundary;
  }

  // The copiers, after what runs them.
  public declarations(): string {
    const running = this.copies.size === 0 ? "" : copyRuntime(this.copied.annotate);
    return `${running}${[...this.copies.values()].map(({ code }) => code).join("")}`;
  }

  // The function that copies a value of the type into the classes, or undefined when it holds no value with methods.
  public copy(type: Type): string | undefined {
    if (!holdsMethods(type, this.copied)) { return undefined; }
    const key = JSON.stringify(type);
    const known = this.copies.get(key);
    if (known !== undefined) { return known.name; }
    const name = `$ltir_from_${this.copies.size}`;
    // Reserve the name before the fields, which may call back into it.
    this.copies.set(key, { name, code: "" });
    this.copies.set(key, { name, code: this.copier(name, type) });
    return name;
  }

  private copier(name: string, type: Type): string {
    const any = this.copied.annotate(() => ": any");
    return `function ${name}(${copied}${any})${any} { ${this.copying(type)}return ${copied}; }\n`;
  }

  // An object of a class is one already, unless the class is generic: its fields may then hold what a host wrote.
  private copying(type: Type): string {
    const { layout } = this.copied;
    const generic = freeTypeVariables(type).length > 0 || (type.kind === "named" && type.args.length > 0);
    const cases = layout.shapes(type).map((shape) => {
      if (shape.kind === "record") { return this.copyingRecord(shape, generic); }
      return shape.kind === "tag" && !primitive(shape.value) ? `if (${layout.is(copied, shape.value)}) { return ${layout.value(shape.value)}; } ` : "";
    });
    const tag = layout.shapes(type).flatMap((shape) => {
      if (shape.kind === "record") { return headTag(shape) ?? []; }
      return shape.kind === "tag" && !primitive(shape.value) ? [shape.value] : [];
    }).at(0);
    const own = tag === undefined || generic || primitive(tag) ? "" : `if (${copied} instanceof ${layout.classOf(tag)}) { return ${copied}; } `;
    return `${own}${cases.join("")}`;
  }

  // Copies a record: the fields that hold values with methods first, which the parts name, then the record of them.
  private copyingRecord(shape: Of<"record">, generic: boolean): string {
    const { layout } = this.copied;
    const tag = headTag(shape);
    const fields = shape.items.flatMap((item, index) => {
      if (tag !== undefined && index === 0) { return []; }
      return [{ read: layout.item(copied, tag, index), copy: this.copied.adapted(item) ? undefined : this.copy(item) }];
    });
    const test = tag === undefined ? `Array.isArray(${copied})` : layout.holds(copied, tag, shape.items.length);
    return `if (${test}) { ${this.rebuilt(tag, fields, generic)} } `;
  }

  // The record of the tag with its fields copied, which is the object given when a generic class's fields did not change.
  private rebuilt(tag: string | undefined, fields: readonly Field[], generic: boolean): string {
    const { layout } = this.copied;
    const parts = fields.filter(({ copy }) => copy !== undefined);
    const values = fields.map((field) => parts.includes(field) ? `${done}[${parts.indexOf(field)}]` : field.read);
    const made = tag === undefined ? `[${values.join(", ")}]` : layout.record(tag, ["", ...values]);
    const unchanged = tag === undefined ? [] : [`${copied} instanceof ${layout.classOf(tag)}`, ...parts.map((field, at) => `${done}[${at}] === ${field.read}`)];
    const built = `${generic && unchanged.length > 0 ? `if (${unchanged.join(" && ")}) { return ${copied}; } ` : ""}return ${made};`;
    if (parts.length === 0) { return built; }
    const any = this.copied.annotate(() => ": any");
    return `return new $ltir_Parts([${parts.map(({ read, copy }) => `[${read}, ${copy}]`).join(", ")}], (${done}${any}) => { ${built} });`;
  }

}

export { JavaScriptCopies, holdsMethods };
