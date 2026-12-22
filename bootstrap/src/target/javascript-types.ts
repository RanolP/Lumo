import type { Binder, LipirFunction, Program, Type } from "#src/lipir/syntax.ts";
import { JavaScriptLayout, headTag } from "#src/target/javascript-layout.ts";
import type { Cases } from "#src/syntax.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { dispatch } from "#src/syntax.ts";
import { freeVariables } from "#src/lipir/names.ts";
import { orderedKeyedEntries } from "#src/lipir/types.ts";
import { representsAsNumber } from "#src/types/integers.ts";

type Mode = "ts" | "js" | "js:dts";
interface HostCap { readonly key: string; readonly url: string }
type Scope = Readonly<ReadonlyMap<string, string>>;
type Fn = Extract<Type, { readonly kind: "fn" }>;

const local = (name: string): string => `$ltir_${name}`;
const variable = (name: string): string => `$type_${name}`;
const argumentsOf = (parts: readonly string[]): string => parts.length === 0 ? "" : `<${parts.join(", ")}>`;
const generics = (parameters: readonly string[]): string => argumentsOf(parameters.map((name) => variable(name)));
const arrowGenerics = (parameters: readonly string[]): string => parameters.length === 1 ? `<${variable(parameters[0])},>` : generics(parameters);
const emptyScope: Scope = new Map();

// Wholly erased syntax, including type arguments and aliases, goes through this gate.
type Annotation = (content: () => string) => string;
const annotations = (typed: boolean): Annotation => (content) => typed ? content() : "";

const builtin = (name: string): string => {
  switch (name) {
    case "String": { return "string"; }
    case "Region": { return "$ltir_Region"; }
    // The garbage collector requires no allocated Block and never calls Alloc or Owner.
    case "Block": { return "never"; }
    default: { throw new Error(`internal error: unknown JavaScript runtime type ${name}`); }
  }
};

const region = "type $ltir_Region = { readonly store: { readonly bytes: { readonly length: number; readonly [index: number]: unknown }; readonly claimed: number }; readonly diff: { readonly at: number; readonly old: unknown; readonly next: $ltir_Region } | undefined };\n";

const freeTypeVariables = (type: Type): readonly string[] => {
  switch (type.kind) {
    case "var": { return [type.name]; }
    case "record": case "union": { return type.items.flatMap((item) => freeTypeVariables(item)); }
    case "named": case "cap": { return type.args.flatMap((item) => freeTypeVariables(item)); }
    case "keyed": { return type.entries.flatMap((entry) => freeTypeVariables(entry.type)); }
    case "fn": { return [type.evidence, ...type.parameters, type.result].flatMap((item) => freeTypeVariables(item)); }
    case "cell": { return freeTypeVariables(type.body).filter((name) => name !== type.name); }
    case "forall": { return freeTypeVariables(type.body).filter((name) => !type.parameters.includes(name)); }
    case "boundary": case "builtin": case "hole": case "int": case "never": case "tag": case "token": { return []; }
    default: { return type satisfies never; }
  }
};

class JavaScriptTypes {
  private readonly program: Readonly<Program>;
  private readonly pointerWidth: PointerWidth;
  public readonly bouncing: boolean;
  public readonly layout: Readonly<JavaScriptLayout>;
  private readonly definitions = new Map<string, string>();
  private readonly recursive = new Map<string, string>();

  private readonly cases: Cases<Type, (scope: Scope) => string> = {
    int: ({ name }) => () => representsAsNumber(name, this.pointerWidth) ? "number" : "bigint",
    builtin: ({ name }) => () => this.runtime(name),
    never: () => () => "never",
    var: ({ name }) => (scope) => scope.get(name) ?? variable(name),
    named: (type) => (scope) => this.reference(type, scope),
    cap: (type) => (scope) => this.reference(type, scope),
    tag: ({ value }) => () => this.layout.valueType(value),
    record: (type) => (scope) => this.layout.recordType(headTag(type), type.items.map((item) => this.type(item, scope))),
    union: ({ items }) => (scope) => items.length === 0 ? "never" : `(${items.map((item) => this.type(item, scope)).join(" | ")})`,
    cell: (type) => (scope) => this.cell(type, scope),
    keyed: ({ entries, evidence }) => (scope) => evidence === true ? `[${orderedKeyedEntries(entries).map(({ type }) => this.type(type, scope)).join(", ")}]` : `{ ${entries.map(({ key, type }) => `${JSON.stringify(key)}: ${this.type(type, scope)}`).join("; ")} }`,
    fn: (type) => (scope) => `(${this.functionType(type, scope)})`,
    forall: (type) => (scope) => this.polymorphic(type, scope),
    boundary: () => () => "symbol",
    // The slot index belongs to this cell, whose other fields can have different types.
    hole: () => () => "[{ [key: string]: unknown }, string | number]",
    token: () => () => "undefined",
  };

  public constructor(program: Readonly<Program>, pointerWidth: PointerWidth, bouncing: boolean) {
    this.program = program;
    this.pointerWidth = pointerWidth;
    this.bouncing = bouncing;
    this.layout = new JavaScriptLayout(program);
  }

  public type(type: Type, scope: Scope = emptyScope): string {
    return dispatch(type, this.cases)(scope);
  }

  public list(types: readonly Type[], scope: Scope = emptyScope): string {
    return types.map((item) => this.type(item, scope)).join(", ");
  }

  public parameters(item: Readonly<LipirFunction>, annotation: Annotation, optionalEvidence = false): readonly string[] {
    const binder = ({ name, type }: Readonly<Binder>): string => `${local(name)}${annotation(() => `: ${this.type(type)}`)}`;
    const evidence = `${local(item.evidence.name)}_thunk${annotation(() => `${optionalEvidence ? "?" : ""}: () => ${this.type(item.evidence.type)}`)}`;
    return [...(item.environment ?? []).map((part) => binder(part)), evidence, ...item.parameters.map((part) => binder(part))];
  }

  // An abort is a result too: a function that may abort returns it in place of its value.
  public result(type: Type, bouncing: boolean, aborts = false): string {
    const result = aborts ? `${this.type(type)} | $ltir_Abort` : this.type(type);
    return bouncing ? `${result} | $ltir_Bounce<${result}>` : result;
  }

  public aliases(): string {
    return [...this.definitions.values()].join("");
  }

  private runtime(name: string): string {
    const type = builtin(name);
    if (type === "$ltir_Region") { this.definitions.set(type, region); }
    return type;
  }

  private functionType(type: Fn, scope: Scope, parameters: readonly string[] = []): string {
    const evidence = `$evidence: () => ${this.type(type.evidence, scope)}`;
    const operands = type.parameters.map((item, index) => `$operand${index}: ${this.type(item, scope)}`);
    const result = type.aborts ? `${this.type(type.result, scope)} | $ltir_Abort` : this.type(type.result, scope);
    return `${generics(parameters)}(${[evidence, ...operands].join(", ")}) => ${this.bouncing ? `${result} | $ltir_Bounce<${result}>` : result}`;
  }

  private polymorphic(type: Extract<Type, { readonly kind: "forall" }>, scope: Scope): string {
    if (type.body.kind !== "fn") { throw new Error(`internal error: JavaScript forall over ${type.body.kind}`); }
    const inner = new Map([...scope, ...type.parameters.map((name) => [name, variable(name)] as const)]);
    return `(${this.functionType(type.body, inner, type.parameters)})`;
  }

  private cell(type: Extract<Type, { readonly kind: "cell" }>, scope: Scope): string {
    if (type.name === undefined) { return this.type(type.body, scope); }
    const parameters = [...new Set(freeTypeVariables(type))];
    const alias = this.cellAlias({ body: type.body, name: type.name }, parameters);
    return `${alias}${argumentsOf(parameters.map((name) => scope.get(name) ?? variable(name)))}`;
  }

  private cellAlias(type: { readonly body: Type; readonly name: string }, parameters: readonly string[]): string {
    const key = JSON.stringify(type);
    const known = this.recursive.get(key);
    if (known !== undefined) { return known; }
    const alias = `$ltir_Cell_${this.recursive.size}`;
    this.recursive.set(key, alias);
    const head = `${alias}${generics(parameters)}`;
    this.definitions.set(alias, `type ${head} = ${this.type(type.body, new Map([[type.name, head]]))};\n`);
    return alias;
  }

  private reference(type: Extract<Type, { readonly kind: "cap" | "named" }>, scope: Scope): string {
    const alias = `$ltir_${type.kind}_${type.name}`;
    if (!this.definitions.has(alias)) { this.alias(alias, type); }
    return `${alias}${argumentsOf(type.args.map((item) => this.type(item, scope)))}`;
  }

  private alias(alias: string, type: Extract<Type, { readonly kind: "cap" | "named" }>): void {
    this.definitions.set(alias, "");
    const declaration = type.kind === "named" ? this.program.types.find(({ name }) => name === type.name) : this.program.caps.find(({ name }) => name === type.name);
    if (declaration === undefined) { throw new Error(`internal error: undeclared JavaScript type ${type.name}`); }
    const head = `${alias}${generics(declaration.parameters)}`;
    const body: Type = "body" in declaration ? declaration.body : { kind: "keyed", entries: declaration.operations };
    this.definitions.set(alias, `type ${head} = ${this.definition(head, body)};\n`);
  }

  private definition(head: string, body: Type): string {
    if (body.kind === "cell" && body.name !== undefined) { return this.type(body.body, new Map([[body.name, head]])); }
    return this.type(body);
  }
}

// A function's JavaScript parameters, its environment first so a closure binds it, and the statement that forces its
// Evidence thunk when the body reads the evidence.
const signatureOf = (item: Readonly<LipirFunction>): { readonly parameters: readonly string[]; readonly forced: string } => {
  const evidence = item.evidence.name;
  const thunk = `${local(evidence)}_thunk`;
  const forced = freeVariables(item.body, []).includes(evidence) ? `const ${local(evidence)} = ${thunk}();` : "";
  return { parameters: [...(item.environment ?? []).map(({ name }) => local(name)), thunk, ...item.parameters.map(({ name }) => local(name))], forced };
};

export type { PointerWidth } from "#src/types/integers.ts";
export type { Annotation, HostCap, Mode };
export { JavaScriptTypes, annotations, argumentsOf, arrowGenerics, freeTypeVariables, generics, local, signatureOf };
