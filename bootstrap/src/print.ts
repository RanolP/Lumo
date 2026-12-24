import type { BundleEntry, CapabilityArgument, CapabilityInstance, Capture, Cases, Comput, Declaration, EffectReference, FunctionDeclaration, FunctionTypeParameter, Inline, Parameter, Pattern, Program, Type, TypeParameter, Value, WithEntry } from "./syntax.ts";
import { argumentName, variableName } from "#src/effects/arguments.ts";
import { dispatch } from "./syntax.ts";
import { unreachable } from "./diagnostic.ts";
import { writtenDeclaration } from "#src/typing/written.ts";

// A tag's delimiter is one backtick longer than the longest backtick run inside it, so the tag reads back unchanged.
// Inside a delimiter of two or more, a space pads each end when the text starts or ends with a backtick, which would join the delimiter, or has a space on both ends, which the reader would take for padding.
// An empty tag, as of the String "", takes two backticks and the padding, since two backticks alone would open a tag.
const tag = (value: string): string => {
  const width = Math.max(value === "" ? 1 : 0, ...(value.match(/`+/gu) ?? []).map((ticks) => ticks.length)) + 1;
  const delimiter = "`".repeat(width);
  const padded = width > 1 && (value === "" || /^`|`$/u.test(value) || /^ .* $/su.test(value)) ? ` ${value} ` : value;
  return `${delimiter}${padded}${delimiter}`;
};
// A type variable, its written name as a tag after it, then its kind.
const typeParameter = ({ name, kindAnnotation, source }: TypeParameter): string => `${name}${source === undefined ? "" : tag(source)}${kindAnnotation === undefined ? "" : `: ${kindAnnotation}`}`;
// A declaration's name, with the name its module wrote as a tag after it.
// The attribute an LMIR fn writes for its inline field (#src/inline.ts).
const inlineAttribute = (inline: Inline | undefined): string => inline === undefined ? "" : `#[inline${inline === "preferred" ? "" : `(${inline})`}] `;
const declared = ({ name, source }: Declaration): string => `${name}${source === undefined ? "" : tag(source)}`;
const typeParameters = (parameters: readonly TypeParameter[]): string => parameters.length === 0 ? "" : `[${parameters.map((parameter) => typeParameter(parameter)).join(", ")}]`;
type TypeText = (type: Type) => string;
const instance = (item: CapabilityInstance, typeText: TypeText): string => item.args === undefined ? item.capability : `${item.capability}[${item.args.map(typeText).join(", ")}]`;
const effectReference = (item: EffectReference, typeText: TypeText): string => item.name === undefined ? instance(item, typeText) : `${item.name}: ${instance(item, typeText)}`;
const effects = (items: readonly EffectReference[], typeText: TypeText): string => items.length === 0 ? "" : `{${items.map((item) => effectReference(item, typeText)).join(", ")}} `;
const capabilityArguments = (items: readonly CapabilityArgument[]): string => items.length === 0 ? "" : `{${items.map((argument) => `${argumentName(argument)}: { ${variableName(argument)} }`).join(", ")}}`;
const capture = (item: Capture, typeText: TypeText): string => {
  if (item.kind === "scope") {return `@${item.scope}`;}
  return item.args === undefined ? item.name : `${item.name}[${item.args.map(typeText).join(", ")}]`;
};
const captures = (items: readonly Capture[], typeText: TypeText): string => items.length === 0 ? "" : ` at {${items.map((item) => capture(item, typeText)).join(", ")}}`;
const pattern = (value: Pattern): string => {
  switch (value.kind) {
    case "capturePattern": { return value.name;
    }
    case "tagPattern": { return tag(value.value);
    }
    case "tuplePattern": { return `(${value.items.map(pattern).join(", ")})`;
    }
    default: { return unreachable(value);
    }
  }
};

// Types and terms print recursively through their case tables, so the tables and the methods that dispatch to them live together.
class LtirPrinter {
  private readonly typeText: TypeText = (type) => this.type(type);

  private readonly typeCases: Cases<Type, string> = {
    tag: (type) => `${tag(type.value)}${(type.args ?? []).length === 0 ? "" : `[${this.types(type.args ?? [])}]`}${captures(type.captures ?? [], this.typeText)}`,
    tuple: (type) => `(${type.items.map((item, index) => `${type.hidden?.[index] === true ? "priv " : ""}${this.element(item, type.labels?.[index])}`).join(", ")})${captures(type.captures ?? [], this.typeText)}`,
    union: (type) => `${type.items.map((item) => this.type(item)).join(" | ")}${captures(type.captures ?? [], this.typeText)}`,
    name: (type) => `${type.name + (type.args.length === 0 ? "" : `[${this.types(type.args)}]`)}${captures(type.captures ?? [], this.typeText)}`,
    mu: (type) => `mu ${type.name}. ${this.type(type.body)}${captures(type.captures ?? [], this.typeText)}`,
    thunk: (type) => `thunk${type.aborts && type.computation.kind === "return" ? "!" : ""} ${effects(type.effects, this.typeText)}${this.type(type.computation)}${captures(type.captures, this.typeText)}`,
    return: (type) => `return ${this.type(type.value)}`,
    function: (type) => `fn${type.aborts ? "!" : ""} ${effects(type.effects, this.typeText)}(${type.parameters.map((parameter) => this.operand(parameter)).join(", ")}) -> ${this.type(type.result)}`,
    forall: (type) => `forall ${type.parameters.map((parameter) => typeParameter(parameter)).join(", ")}. ${this.type(type.body)}`,
    bundle: (type) => `bundle { ${type.entries.map((entry) => `${tag(entry.tag)}: ${this.type(entry.type)}`).join(", ")} }`,
    handler: (type) => `handler[${this.type(type.result)}] ${effects(type.effects, this.typeText)}for ${type.capabilities.map((item) => instance(item, this.typeText)).join(", ")}${captures(type.captures, this.typeText)}`,
  };

  private readonly expressionCases: Cases<Value | Comput, string> = {
    name: (expression) => expression.name,
    tag: (expression) => tag(expression.value),
    tuple: (expression) => `(${expression.items.map((item) => this.expression(item)).join(", ")})`,
    thunk: (expression) => `thunk ${this.grouped(expression.body)}`,
    roll: (expression) => `roll ${this.grouped(expression.value)}`,
    unroll: (expression) => `unroll ${this.grouped(expression.value)}`,
    force: (expression) => `force ${this.grouped(expression.value)}`,
    return: (expression) => `return ${this.grouped(expression.value)}`,
    dup: (expression) => `dup ${this.grouped(expression.value)}`,
    drop: (expression) => `drop ${this.grouped(expression.value)}`,
    assertValue: (expression) => `${this.grouped(expression.value)} : ${this.type(expression.type)}`,
    assertComput: (expression) => `${this.grouped(expression.value)} : ${this.type(expression.type)}`,
    call: (expression) => `${expression.callee.kind === "name" ? expression.callee.name : this.grouped(expression.callee)}${expression.typeArguments.length === 0 ? "" : `[${this.types(expression.typeArguments)}]`}${capabilityArguments(expression.capabilityArguments)}${this.arguments(expression.arguments)}`,
    bundleAccess: (expression) => `${this.grouped(expression.bundle)}${tag(expression.tag)}`,
    bundle: (expression) => `bundle { ${this.entries(expression.entries)} }`,
    function: (expression) => `fn${expression.aborts ? "!" : ""}${typeParameters(expression.typeParameters)} ${effects(expression.effects, this.typeText)}${this.parameters(expression.parameters)}: ${this.type(expression.result)} := ${this.expression(expression.body)}`,
    perform: (expression) => `perform ${instance(expression, this.typeText)}${tag(expression.tag)}${capabilityArguments(expression.capabilityArguments ?? [])}${this.arguments(expression.arguments)}`,
    let: (expression) => `let ${expression.name} = ${this.expression(expression.value)} in ${this.expression(expression.body)}`,
    match: (expression) => `${this.grouped(expression.value)} match { ${expression.cases.map((matchCase) => `case ${pattern(matchCase.pattern)} => ${this.expression(matchCase.body)}`).join(", ")} }`,
    jump: (expression) => `jump ${expression.name}${this.arguments(expression.arguments)}`,
    handler: (expression) => `handler[${this.type(expression.result)}] { ${expression.capabilities.map((capability) => `${instance(capability, this.typeText)} { ${this.entries(capability.entries)} }`).join(", ")} }`,
    with: (expression) => `with { ${expression.entries.map((entry) => this.withEntry(entry)).join(", ")} } in ${this.expression(expression.body)}`,
    abort: (expression) => `abort ${this.grouped(expression.value)}`,
  };

  public program(program: Program): string {
    return `${program.declarations.map((declaration) => this.declaration(declaration)).join("\n\n")}\n`;
  }

  // What an importer can see of a declaration: everything except a function's body.
  public header(declaration: Declaration): string {
    if (declaration.kind !== "functionDeclaration") {return this.declaration(declaration);}
    return `fn${declaration.aborts ? "!" : ""} ${declared(declaration)}${typeParameters(declaration.typeParameters)} ${effects(declaration.effects, this.typeText)}${this.parameters(declaration.parameters)}: ${this.type(declaration.result)}`;
  }

  // A checked function prints as written: its assertions' written types name values where the checked ones hold the scopes the checker opened, which LTIR cannot write.
  private functionDeclaration(declaration: FunctionDeclaration): string {
    return `${inlineAttribute(declaration.inline)}fn${declaration.aborts ? "!" : ""} ${declared(declaration)}${typeParameters(declaration.typeParameters)} ${effects(declaration.effects, this.typeText)}${this.parameters(declaration.parameters)}: ${this.type(declaration.result)} :=\n  ${this.expression(declaration.body)}`;
  }

  private declaration(declaration: Declaration): string {
    switch (declaration.kind) {
      case "typeDeclaration": { return `type ${declared(declaration)}${typeParameters(declaration.parameters)} = ${this.type(declaration.body)}`;
      }
      case "capabilityDeclaration": { return `cap ${declared(declaration)}${typeParameters(declaration.parameters)} { ${declaration.entries.map((entry) => `${tag(entry.tag)}: ${this.type(entry.type)}`).join(", ")} }`;
      }
      case "functionDeclaration": { return this.functionDeclaration(writtenDeclaration(declaration));
      }
      default: { return unreachable(declaration);
      }
    }
  }

  private type(type: Type): string {
    return dispatch(type, this.typeCases);
  }

  // A function type's parameter, under the name its captures use, or the one the program wrote as a tag.
  private operand({ name, source, type }: FunctionTypeParameter): string {
    if (name !== undefined) { return `${name}: ${this.type(type)}`; }
    return source === undefined ? this.type(type) : `${tag(source)}: ${this.type(type)}`;
  }

  private element(type: Type, label: string | undefined): string {
    return label === undefined ? this.type(type) : `${tag(label)}: ${this.type(type)}`;
  }

  private types(types: readonly Type[]): string {
    return types.map((type) => this.type(type)).join(", ");
  }

  private expression(expression: Value | Comput): string {
    return dispatch(expression, this.expressionCases);
  }

  private grouped(expression: Value | Comput): string {
    return `{ ${this.expression(expression)} }`;
  }

  private arguments(values: readonly Value[]): string {
    return `(${values.map((value) => this.grouped(value)).join(", ")})`;
  }

  private parameters(parameters: readonly Parameter[]): string {
    return `(${parameters.map(({ name, source, type }) => `${name}${source === undefined ? "" : tag(source)}: ${this.type(type)}`).join(", ")})`;
  }

  private withEntry(entry: WithEntry): string {
    if (entry.kind === "joinEntry") {return `${entry.name} = join ${this.parameters(entry.parameters)} := ${this.expression(entry.joinBody)}`;}
    return `{${entry.bindings.map((binding) => `${binding.name}: ${instance(binding, this.typeText)}`).join(", ")}} = ${this.expression(entry.handler)}`;
  }

  private entries(entries: readonly BundleEntry[]): string {
    return entries.map((entry) => `${tag(entry.tag)}: ${this.expression(entry.value)}`).join(", ");
  }
}

const printer = new LtirPrinter();

export const print = (program: Program): string => printer.program(program);
export const printHeader = (declaration: Declaration): string => printer.header(declaration);
