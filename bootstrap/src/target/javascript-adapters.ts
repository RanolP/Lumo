import type { Annotation, JavaScriptTypes, Scope } from "#src/target/javascript-types.ts";
import type { Declared, Of } from "#src/lipir/types.ts";
import { argumentsOf, arrowGenerics, freeTypeVariables, generics, scopeOf } from "#src/target/javascript-types.ts";
import { enumOf, headTag, primitive } from "#src/target/javascript-layout.ts";
import { expand, operation, orderedKeyedEntries } from "#src/lipir/types.ts";
import type { JavaScriptLayout } from "#src/target/javascript-layout.ts";
import type { PublicNames } from "#src/target/javascript-names.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { readVariantTag } from "#src/types/variant-tags.ts";

// Where a value crosses the boundary (lipir.typ JS 내보내기). A JavaScript function takes its operands alone, and a Lumo
// Function value takes its evidence thunk first, so each function that crosses, a callback, a handler's operation or a
// Returned function, is wrapped the same way. A value of a type with methods, or one that holds such a value, that
// JavaScript may have written as a plain object is copied into the module's classes, so what comes back has its methods.
// Every other value is the same on both sides.

type Fn = Of<"fn">;
interface Arrow { readonly type: Fn; readonly parameters: readonly string[] }

interface Boundary {
  readonly annotate: Annotation;
  readonly types: Readonly<JavaScriptTypes>;
  readonly declarations: Declared;
  // The evidence keys the module supplies itself.
  readonly supplied: Readonly<ReadonlySet<string>>;
  readonly bouncing: boolean;
  // The enums and structs that have methods.
  readonly methods: Readonly<ReadonlySet<string>>;
}

const identifier = /^[A-Za-z_$][\w$]*$/u;
const copied = "$ltir_value";
const emptyScope: Scope = new Map();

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

class JavaScriptAdapters {
  // Whether an adapter throws an abort to its JavaScript caller.
  public escapes = false;
  private readonly boundary: Boundary;
  private readonly provided = new Map<string, { readonly name: string; readonly code: string }>();
  private readonly copies = new Map<string, { readonly name: string; readonly code: string }>();

  public constructor(boundary: Readonly<Boundary>) {
    this.boundary = boundary;
  }

  // The written names, which only a d.mts takes.
  public get names(): PublicNames | undefined {
    return this.boundary.types.names;
  }

  // Writes types as ones JavaScript gives, or as ones it takes.
  public given<Written>(taking: boolean, write: () => Written): Written {
    return this.boundary.types.given(taking, write);
  }

  // A value given by JavaScript, as Lumo holds it.
  public lumo(value: string, type: Type, depth = 0): string {
    const fn = this.fn(type);
    if (fn === undefined) {
      const copy = this.copy(type);
      return copy === undefined ? value : `${copy}(${value})`;
    }
    if (!identifier.test(value)) { return `(($ltir_f${depth}) => ${this.lumo(`$ltir_f${depth}`, type, depth + 1)})(${value})`; }
    const performed = this.performed(value, fn.type, depth);
    return fn.boxed === undefined ? performed : `(_$ltir_b${depth}) => ${performed}`;
  }

  // A value Lumo holds, as JavaScript reads it.
  public js(value: string, type: Type, depth = 0): string {
    const fn = this.fn(type);
    if (fn === undefined) { return value; }
    const held = fn.boxed === undefined ? value : this.run(`${value}(${this.evidence(fn.boxed.evidence)})`, fn.boxed.aborts);
    if (identifier.test(held)) { return this.called(held, fn, depth); }
    return `(($ltir_f${depth}) => ${this.called(`$ltir_f${depth}`, fn, depth + 1)})(${held})`;
  }

  // A host object as the cap Lumo performs: each operation calls the object's method, so the object stays its this.
  public handler(object: string, cap: Of<"cap">): string {
    const declaration = this.boundary.declarations.caps.get(cap.name);
    const operations = (declaration?.operations ?? []).map(({ key }) => {
      const fn = this.arrow(operation(this.boundary.declarations, cap, key) ?? cap);
      if (fn === undefined) { throw new Error(`internal error: ${cap.name} has no operation ${key}`); }
      return `${JSON.stringify(key)}: ${this.performed(`${object}[${JSON.stringify(key)}]`, fn.type, 0)}`;
    });
    return `{ ${operations.join(", ")} }`;
  }

  public type(type: Type, scope: Scope = emptyScope): string {
    const fn = this.fn(type);
    if (fn === undefined) { return this.boundary.types.type(type, scope); }
    return `(${generics(fn.parameters)}${this.signature(fn.type, " => ", { scope })})`;
  }

  // The type a host object has to have to handle a cap: in a d.mts, the cap's declared name, and elsewhere its methods.
  public handlerType(cap: Of<"cap">, scope: Scope = emptyScope): string {
    const { names } = this.boundary.types;
    const declaration = this.boundary.declarations.caps.get(cap.name);
    const written = names?.declaration(cap.name);
    if (declaration === undefined || names === undefined || written === undefined) { return this.methods(cap, scope); }
    const parameters = names.variables(cap.name);
    this.boundary.types.define(written, () => {
      const general: Of<"cap"> = { ...cap, args: declaration.parameters.map((name) => ({ kind: "var", name })) };
      return `export type ${written}${argumentsOf(parameters)} = ${this.methods(general, scopeOf(declaration.parameters, parameters))};\n`;
    });
    return `${written}${argumentsOf(cap.args.map((item) => this.boundary.types.type(item, scope)))}`;
  }

  // The methods of a cap's operations.
  private methods(cap: Of<"cap">, scope: Scope): string {
    const declaration = this.boundary.declarations.caps.get(cap.name);
    const methods = (declaration?.operations ?? []).map(({ key }) => {
      const fn = this.arrow(operation(this.boundary.declarations, cap, key) ?? cap);
      const operands = this.boundary.types.names?.operands(cap.name, key);
      return fn === undefined ? "" : `${JSON.stringify(key)}${generics(fn.parameters)}${this.signature(fn.type, ": ", { scope, operands })}`;
    });
    return `{ ${methods.join("; ")} }`;
  }

  private signature(type: Fn, arrow: string, { scope, operands }: { readonly scope: Scope; readonly operands?: readonly string[] }): string {
    // What a function takes goes the other way from what it returns.
    const parameters = this.given(!this.boundary.types.taking, () => type.parameters.map((item, index) => `${operands?.[index] ?? `arg${index}`}: ${this.type(item, scope)}`));
    const result = this.isUnit(type.result) ? "void" : this.type(type.result, scope);
    return `(${parameters.join(", ")})${arrow}${result}`;
  }

  private arrow(type: Type): Arrow | undefined {
    const expanded = expand(this.boundary.declarations, type);
    if (expanded.kind === "fn") { return { type: expanded, parameters: [] }; }
    return expanded.kind === "forall" && expanded.body.kind === "fn" ? { type: expanded.body, parameters: expanded.parameters } : undefined;
  }

  // A function value's type. A boxed function is a thunk that gives the function (lumo.typ box), which JavaScript sees
  // As the function alone.
  private fn(type: Type): (Arrow & { readonly boxed?: Fn }) | undefined {
    const outer = this.arrow(type);
    if (outer === undefined || outer.parameters.length > 0 || outer.type.parameters.length > 0) { return outer; }
    const inner = this.arrow(outer.type.result);
    return inner === undefined ? outer : { ...inner, boxed: outer.type };
  }

  private isUnit(type: Type): boolean {
    const expanded = expand(this.boundary.declarations, type);
    return expanded.kind === "record" && expanded.items.length === 0;
  }

  // The Lumo function value that calls the JavaScript function `callee`. Its place says its parameters' types.
  private performed(callee: string, type: Fn, depth: number): string {
    const names = type.parameters.map((_item, index) => `$ltir_a${depth}_${index}`);
    const evidence = `_$ltir_a${depth}`;
    const call = `${callee}(${names.map((name, index) => this.js(name, type.parameters[index], depth + 1)).join(", ")})`;
    return `(${[evidence, ...names].join(", ")}) => ${this.answer(call, type.result, depth + 1)}`;
  }

  // What the Lumo function returns for a JavaScript call: unit for no value, and never a value where none may come back.
  private answer(call: string, result: Type, depth: number): string {
    const expanded = expand(this.boundary.declarations, result);
    if (expanded.kind === "never") { return `{ ${call}; throw new Error("lumo: a handler that cannot return did"); }`; }
    return this.isUnit(expanded) ? `{ ${call}; return []; }` : this.lumo(call, expanded, depth);
  }

  // The JavaScript function that calls the Lumo function value `value`.
  private called(value: string, { type, parameters }: Readonly<Arrow>, depth: number): string {
    const { annotate } = this.boundary;
    const names = type.parameters.map((_item, index) => `$ltir_a${depth}_${index}`);
    const binders = names.map((name, index) => `${name}${annotate(() => `: ${this.type(type.parameters[index])}`)}`);
    const operands = names.map((name, index) => this.lumo(name, type.parameters[index], depth + 1));
    const generic = annotate(() => arrowGenerics(parameters));
    return `${generic}(${binders.join(", ")}) => ${this.js(this.run(`${value}(${[this.evidence(type.evidence), ...operands].join(", ")})`, type.aborts), type.result, depth + 1)}`;
  }

  // The evidence thunk of a function handed to JavaScript, whose caps the module has to supply.
  private evidence(type: Type): string {
    const entries = type.kind === "keyed" ? orderedKeyedEntries(type.entries) : [];
    const slots = entries.map(({ key, type: slot }) => {
      if (!this.boundary.supplied.has(key)) { throw new Error(`a function that requires ${key} cannot be handed to JavaScript`); }
      return this.slot(key, slot);
    });
    return `() => [${slots.join(", ")}]`;
  }

  // A cap the module supplies. Its key can spell a whole type, so each is looked up once, under a short name. A Layout
  // Differs only in whether its element is u8, so every export shares the two.
  public slot(key: string, type: Type): string {
    if (type.kind === "cap" && type.name === "Layout") {
      const [element] = type.args;
      return this.cast(type, element.kind === "int" && element.name === "u8" ? "Layout[u8]" : "Layout");
    }
    const known = this.provided.get(key);
    if (known !== undefined) { return known.name; }
    const name = `$ltir_given_${this.provided.size}`;
    this.provided.set(key, { name, code: `const ${name} = ${this.cast(type, key)};\n` });
    return name;
  }

  // The declarations of the names slot and copy gave.
  public declarations(): string {
    return [...this.provided.values(), ...this.copies.values()].map(({ code }) => code).join("");
  }

  // The function that copies a value of the type into the classes, or undefined when it holds no value with methods.
  private copy(type: Type): string | undefined {
    if (!holdsMethods(type, { layout: this.boundary.types.layout, methods: this.boundary.methods })) { return undefined; }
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
    const any = this.boundary.annotate(() => ": any");
    return `function ${name}(${copied}${any})${any} { ${this.copying(type)}return ${copied}; }\n`;
  }

  // An object of a class is one already, unless the class is generic: its fields may then hold what a host wrote.
  private copying(type: Type): string {
    const { layout } = this.boundary.types;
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

  private copyingRecord(shape: Of<"record">, generic: boolean): string {
    const { layout } = this.boundary.types;
    const tag = headTag(shape);
    const items = shape.items.map((item, index) => {
      if (tag !== undefined && index === 0) { return ""; }
      const read = layout.item(copied, tag, index);
      const copy = this.fn(item) === undefined ? this.copy(item) : undefined;
      return copy === undefined ? read : `${copy}(${read})`;
    });
    if (tag === undefined) { return `if (Array.isArray(${copied})) { return [${items.join(", ")}]; } `; }
    return `if (${layout.holds(copied, tag, shape.items.length)}) { ${this.rebuilt(tag, items.slice(1), generic)} } `;
  }

  // The object of the tag with the fields copied, which is the one given when a generic class's fields did not change.
  private rebuilt(tag: string, items: readonly string[], generic: boolean): string {
    const { layout } = this.boundary.types;
    const fields = items.map((_item, at) => `$ltir_copy${at}`);
    const read = fields.map((field, at) => `const ${field} = ${items[at]}; `).join("");
    const unchanged = [`${copied} instanceof ${layout.classOf(tag)}`, ...fields.map((field, at) => `${field} === ${layout.item(copied, tag, at + 1)}`)];
    const same = generic ? `if (${unchanged.join(" && ")}) { return ${copied}; } ` : "";
    return `${read}${same}return ${layout.record(tag, ["", ...fields])};`;
  }

  private cast(type: Type, key: string): string {
    const { annotate, types } = this.boundary;
    return `$ltir_host${annotate(() => `<${types.type(type)}>`)}(supplied[${JSON.stringify(key)}])`;
  }

  // A call's value: its bounces run, and an abort thrown.
  public run(call: string, aborts: boolean): string {
    return this.escaping(this.boundary.bouncing ? `$ltir_run(${call})` : call, aborts);
  }

  // A result whose abort is thrown to JavaScript.
  public escaping(value: string, aborts: boolean): string {
    this.escapes ||= aborts;
    return aborts ? `$ltir_escape(${value})` : value;
  }
}

export type { Boundary };
export { JavaScriptAdapters, holdsMethods };
