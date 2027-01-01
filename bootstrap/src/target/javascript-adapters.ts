import type { Annotation, JavaScriptTypes, Scope } from "#src/target/javascript-types.ts";
import type { Declared, Of } from "#src/lipir/types.ts";
import { argumentsOf, arrowGenerics, generics, scopeOf } from "#src/target/javascript-types.ts";
import { expand, operation, orderedKeyedEntries } from "#src/lipir/types.ts";
import { CompileError } from "#src/compile-error.ts";
import { JavaScriptCopies } from "#src/target/javascript-copies.ts";
import type { PublicNames } from "#src/target/javascript-names.ts";
import type { Type } from "#src/lipir/syntax.ts";

// Where a value crosses the boundary (lipir.typ JS 내보내기). A JavaScript function takes its operands alone, and a Lumo
// Function value takes its evidence thunk first, so each function that crosses, a callback, a handler's operation or a
// Returned function, is wrapped the same way. A value of a type with methods, or one that holds such a value, that
// JavaScript may have written as a plain object is copied into the module's classes (javascript-copies.ts). Every other
// Value is the same on both sides.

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
  // The code of a value JavaScript holds from here on.
  readonly held: (code: string, type: Type) => string;
}

const identifier = /^[A-Za-z_$][\w$]*$/u;
const emptyScope: Scope = new Map();

class JavaScriptAdapters {
  // Whether an adapter throws an abort to its JavaScript caller.
  public escapes = false;
  private readonly boundary: Boundary;
  private readonly provided = new Map<string, { readonly name: string; readonly code: string }>();
  private readonly copies: JavaScriptCopies;

  public constructor(boundary: Readonly<Boundary>) {
    this.boundary = boundary;
    this.copies = new JavaScriptCopies({ annotate: boundary.annotate, layout: boundary.types.layout, methods: boundary.methods, held: boundary.held, adapted: (type: Type): boolean => this.fn(type) !== undefined });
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
      const copy = this.copies.copy(type);
      return copy === undefined ? value : `$ltir_copied(${value}, ${copy})`;
    }
    if (!identifier.test(value)) { return `(($ltir_f${depth}) => ${this.lumo(`$ltir_f${depth}`, type, depth + 1)})(${value})`; }
    const performed = this.performed(value, fn.type, depth);
    return fn.boxed === undefined ? performed : `(_$ltir_b${depth}) => ${performed}`;
  }

  // A value Lumo holds, as JavaScript reads it.
  public js(value: string, type: Type, depth = 0): string {
    const fn = this.fn(type);
    // JavaScript may hold what it is given as often as it likes.
    if (fn === undefined) { return this.boundary.held(value, type); }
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
      if (!this.boundary.supplied.has(key)) { throw new CompileError(`a function that requires ${key} cannot be handed to JavaScript`); }
      return this.slot(key, slot);
    });
    return `() => [${slots.join(", ")}]`;
  }

  // A cap the module supplies. Its key can spell a whole type, so each is looked up once, under a short name. Every
  // Export shares one Array, which counts its elements by what they are.
  public slot(key: string, type: Type): string {
    if (type.kind === "cap" && type.name === "Array") {
      return this.cast(type, "Array");
    }
    const known = this.provided.get(key);
    if (known !== undefined) { return known.name; }
    const name = `$ltir_given_${this.provided.size}`;
    this.provided.set(key, { name, code: `const ${name} = ${this.cast(type, key)};\n` });
    return name;
  }

  // The declarations of the names slot gave, and of the copiers.
  public declarations(): string {
    return `${[...this.provided.values()].map(({ code }) => code).join("")}${this.copies.declarations()}`;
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
export { JavaScriptAdapters };
