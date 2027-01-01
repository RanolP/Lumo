import type { Binder, LipirFunction, Program, Type } from "#src/lipir/syntax.ts";
import { JavaScriptLayout, headTag } from "#src/target/javascript-layout.ts";
import type { Cases } from "#src/syntax.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import type { PublicNames } from "#src/target/javascript-names.ts";
import { dispatch } from "#src/syntax.ts";
import { freeVariables } from "#src/lipir/names.ts";
import { orderedKeyedEntries } from "#src/lipir/types.ts";
import { readVariantTag } from "#src/types/variant-tags.ts";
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

// The scope a written declaration reads its type variables in, and the head of its type parameters.
const scopeOf = (names: readonly string[], written: readonly string[]): Scope => new Map(names.slice(0, written.length).map((name, index) => [name, written[index]] as const));

// Wholly erased syntax, including type arguments and aliases, goes through this gate.
type Annotation = (content: () => string) => string;
const annotations = (typed: boolean): Annotation => (content) => typed ? content() : "";

const builtin = (name: string): string => {
  switch (name) {
    case "String": { return "string"; }
    // The garbage collector requires no allocated Block and never calls Alloc.
    case "Block": { return "never"; }
    default: { throw new Error(`internal error: unknown JavaScript runtime type ${name}`); }
  }
};

const freeTypeVariables = (type: Type): readonly string[] => {
  switch (type.kind) {
    case "var": { return [type.name]; }
    case "record": case "union": { return type.items.flatMap((item) => freeTypeVariables(item)); }
    case "named": case "cap": { return type.args.flatMap((item) => freeTypeVariables(item)); }
    case "keyed": { return type.entries.flatMap((entry) => freeTypeVariables(entry.type)); }
    case "fn": { return [type.evidence, ...type.parameters, type.result].flatMap((item) => freeTypeVariables(item)); }
    case "cell": { return freeTypeVariables(type.body).filter((name) => name !== type.name); }
    case "forall": { return freeTypeVariables(type.body).filter((name) => !type.parameters.includes(name)); }
    case "boundary": case "builtin": case "float": case "hole": case "int": case "never": case "tag": case "token": { return []; }
    default: { return type satisfies never; }
  }
};

// What a d.mts says about the types with methods: a value the module returns has them, one a host writes does not.
interface Hosted {
  // Whether a value of the type holds one of a type with methods.
  readonly holds: (type: Type) => boolean;
  // Whether a declaration's fields hold one.
  readonly holdsWithin: (name: string) => boolean;
  // The type of a declaration's methods, when it has some.
  readonly methods: (name: string, parameters: readonly string[]) => string | undefined;
}

interface Written { readonly alias: string; readonly written: string | undefined; readonly parameters: readonly string[] }

class JavaScriptTypes {
  private readonly program: Readonly<Program>;
  private readonly pointerWidth: PointerWidth;
  public readonly bouncing: boolean;
  // The written names, which only a d.mts takes.
  public readonly names: PublicNames | undefined;
  public readonly layout: Readonly<JavaScriptLayout>;
  private readonly definitions = new Map<string, string>();
  private readonly recursive = new Map<string, string>();
  // The exported type being defined and its type parameters, which its priv fields are marked with.
  private owner: { readonly name: string; readonly parameters: readonly string[] } | undefined;
  public hosted: Hosted | undefined;
  // Whether the type being written is one a host gives.
  public taking = false;

  private readonly cases: Cases<Type, (scope: Scope) => string> = {
    float: () => () => "number",
    int: ({ name }) => () => representsAsNumber(name, this.pointerWidth) ? "number" : "bigint",
    builtin: ({ name }) => () => builtin(name),
    never: () => () => "never",
    var: ({ name }) => (scope) => scope.get(name) ?? variable(name),
    named: (type) => (scope) => this.reference(type, scope),
    cap: (type) => (scope) => this.reference(type, scope),
    tag: ({ value }) => () => this.layout.valueType(value),
    record: (type) => (scope) => this.record(type, scope),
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

  public constructor(program: Readonly<Program>, pointerWidth: PointerWidth, { bouncing, names }: { readonly bouncing: boolean; readonly names?: PublicNames }) {
    this.names = names;
    this.program = program;
    this.pointerWidth = pointerWidth;
    this.bouncing = bouncing;
    this.layout = new JavaScriptLayout(program);
  }

  public type(type: Type, scope: Scope = emptyScope): string {
    return dispatch(type, this.cases)(scope);
  }

  public given<Result>(taking: boolean, write: () => Result): Result {
    const outer = this.taking;
    this.taking = taking;
    try { return write(); } finally { this.taking = outer; }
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

  // Adds a declaration the file writes once, under its name.
  public define(name: string, code: () => string): void {
    if (this.definitions.has(name)) { return; }
    this.definitions.set(name, "");
    this.definitions.set(name, code());
  }

  // A priv field stays out of an exported type, which a unique symbol keeps a host from writing.
  private record(type: Extract<Type, { readonly kind: "record" }>, scope: Scope): string {
    const hidden = this.names === undefined ? undefined : type.hidden;
    const items = type.items.map((item, index) => hidden?.[index] === true ? undefined : this.type(item, scope));
    return this.layout.recordType(headTag(type), items, hidden === undefined ? undefined : this.brand(type));
  }

  private brand(type: Extract<Type, { readonly kind: "record" }>): string {
    const { opaque } = this.names ?? { opaque: "opaque" };
    this.define(opaque, () => `declare const ${opaque}: unique symbol;\n`);
    const tag = readVariantTag(headTag(type) ?? "");
    const variant = tag === undefined || tag.enumName === tag.variant ? "" : `.${tag.variant}`;
    const label = `${this.owner?.name ?? tag?.enumName ?? ""}${variant}`;
    return `{ readonly [${opaque}]: [${[JSON.stringify(label), ...this.owner?.parameters ?? []].join(", ")}] }`;
  }

  private functionType(type: Fn, scope: Scope, parameters: readonly string[] = []): string {
    const evidence = `$evidence: () => ${this.type(type.evidence, scope)}`;
    const operands = this.given(!this.taking, () => type.parameters.map((item, index) => `$operand${index}: ${this.type(item, scope)}`));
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
    const key = JSON.stringify([type, this.taking && this.hosted !== undefined]);
    const known = this.recursive.get(key);
    if (known !== undefined) { return known; }
    const alias = `$ltir_Cell_${this.recursive.size}`;
    this.recursive.set(key, alias);
    const head = `${alias}${generics(parameters)}`;
    this.definitions.set(alias, `type ${head} = ${this.type(type.body, new Map([[type.name, head]]))};\n`);
    return alias;
  }

  private reference(type: Extract<Type, { readonly kind: "cap" | "named" }>, scope: Scope): string {
    if (JavaScriptLayout.isBytes(type) || JavaScriptLayout.isVec(type)) { return this.array(type, scope); }
    // A cap a value holds is its internal form; the type a host writes for it has the declared name (adapters).
    const written = type.kind === "named" ? this.names?.declaration(type.name) : undefined;
    // A host writes a type that holds methods without them, which has a name of its own.
    const data = written !== undefined && this.taking && this.hosted?.holds(type) === true ? this.names?.data(type.name) : undefined;
    const alias = data ?? written ?? `$ltir_${type.kind}_${type.name}`;
    if (!this.definitions.has(alias)) { this.alias({ alias, written, parameters: this.parametersOf(type) }, type, data !== undefined); }
    return `${alias}${argumentsOf(type.args.map((item) => this.type(item, scope)))}`;
  }

  // An array a host reads and does not write: one the module holds too is frozen.
  private array(type: Type, scope: Scope): string {
    const element = JavaScriptLayout.element(type);
    if (element === undefined) { return this.names === undefined ? "Uint8Array" : "Readonly<Uint8Array>"; }
    const written = this.type(element, scope);
    return `${this.names === undefined ? "" : "readonly "}${/^(?:[\w$.]+(?:<[^<>]*>)?|\[.*\])$/u.test(written) ? written : `(${written})`}[]`;
  }

  private parametersOf(type: Extract<Type, { readonly kind: "cap" | "named" }>): readonly string[] {
    if (type.kind === "named" && this.names?.declaration(type.name) !== undefined) { return this.names.variables(type.name); }
    const declaration = type.kind === "named" ? this.program.types.find(({ name }) => name === type.name) : this.program.caps.find(({ name }) => name === type.name);
    return declaration?.parameters.map((name) => variable(name)) ?? [];
  }

  private alias(head: Readonly<Written>, type: Extract<Type, { readonly kind: "cap" | "named" }>, data: boolean): void {
    this.definitions.set(head.alias, "");
    const declaration = type.kind === "named" ? this.program.types.find(({ name }) => name === type.name) : this.program.caps.find(({ name }) => name === type.name);
    if (declaration === undefined) { throw new Error(`internal error: undeclared JavaScript type ${type.name}`); }
    const body: Type = "body" in declaration ? declaration.body : { kind: "keyed", entries: declaration.operations };
    const scope = scopeOf(declaration.parameters, head.parameters);
    const methods = data || type.kind !== "named" || head.written === undefined ? undefined : this.hosted?.methods(type.name, head.parameters);
    // The methods go on the type a host writes, unless a field holds methods too, which that one lacks.
    const plain = methods !== undefined && this.hosted?.holdsWithin(type.name) === false ? this.given(true, () => this.reference({ ...type, args: declaration.parameters.map((name) => ({ kind: "var", name })) }, scope)) : undefined;
    this.definitions.set(head.alias, this.given(data, () => this.owned(head, { body, scope, methods, plain })));
  }

  // One alias's declaration, exported under its written name, with its priv fields marked as its own.
  private owned({ alias, written, parameters }: Readonly<Written>, { body, scope, methods, plain }: { readonly body: Type; readonly scope: Scope; readonly methods: string | undefined; readonly plain: string | undefined }): string {
    const head = `${alias}${argumentsOf(parameters)}`;
    const outer = this.owner;
    this.owner = written === undefined ? undefined : { name: written, parameters };
    const held = plain ?? this.definition(head, body, scope);
    const code = `${written === undefined ? "" : "export "}type ${head} = ${methods === undefined ? held : `${held} & ${methods}`};\n`;
    this.owner = outer;
    return code;
  }

  private definition(head: string, body: Type, scope: Scope): string {
    if (body.kind === "cell" && body.name !== undefined) { return this.type(body.body, new Map([...scope, [body.name, head]])); }
    return this.type(body, scope);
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
export type { Annotation, Hosted, HostCap, Mode, Scope };
export { JavaScriptTypes, annotations, argumentsOf, arrowGenerics, freeTypeVariables, generics, local, scopeOf, signatureOf };
