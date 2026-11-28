import type { BundleEntry, CapabilityInstance, Cases, Comput, Declaration, EffectReference, Parameter, Pattern, Program, Type, TypeParameter, Value, WithEntry } from "./syntax.ts";
import { dispatch } from "./syntax.ts";
import { unreachable } from "./diagnostic.ts";

// A tag's delimiter is one backtick longer than the longest backtick run inside it, so the tag reads back unchanged.
const tag = (value: string): string => {
  const width = Math.max(0, ...(value.match(/`+/gu) ?? []).map((ticks) => ticks.length)) + 1;
  const delimiter = "`".repeat(width);
  return `${delimiter}${value}${delimiter}`;
};
const typeParameter = ({ name, kindAnnotation }: TypeParameter): string => kindAnnotation === undefined ? name : `${name}: ${kindAnnotation}`;
const typeParameters = (parameters: readonly TypeParameter[]): string => parameters.length === 0 ? "" : `[${parameters.map((parameter) => typeParameter(parameter)).join(", ")}]`;
type TypeText = (type: Type) => string;
const instance = (item: CapabilityInstance, typeText: TypeText): string => item.args === undefined ? item.capability : `${item.capability}[${item.args.map(typeText).join(", ")}]`;
const effectReference = (item: EffectReference, typeText: TypeText): string => {
  if (item.kind === "row") {return `..${item.row}`;}
  return item.name === undefined ? instance(item, typeText) : `${item.name}: ${instance(item, typeText)}`;
};
const effects = (items: readonly EffectReference[], typeText: TypeText): string => items.length === 0 ? "" : `{${items.map((item) => effectReference(item, typeText)).join(", ")}} `;
// An aborting operation prints the `Abort` that parsing took out of its effect set.
const withAbort = (type: Type): Type => {
  if (type.kind === "forall") {return { ...type, body: withAbort(type.body) };}
  return type.kind === "function" ? { ...type, effects: [{ kind: "capability", capability: "Abort", loc: type.loc }, ...type.effects] } : type;
};
const captures = (items: readonly string[]): string => items.length === 0 ? "" : ` at {${items.join(", ")}}`;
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
    tag: (type) => tag(type.value),
    tuple: (type) => `(${this.types(type.items)})`,
    union: (type) => type.items.map((item) => this.type(item)).join(" | "),
    name: (type) => type.name + (type.args.length === 0 ? "" : `[${this.types(type.args)}]`) + (type.effectArgs === undefined ? "" : `{${effects(type.effectArgs, this.typeText).trimEnd().slice(1, -1)}}`),
    mu: (type) => `mu ${type.name}. ${this.type(type.body)}`,
    thunk: (type) => `thunk ${effects(type.effects, this.typeText)}${this.type(type.computation)}${captures(type.captures)}`,
    return: (type) => `return ${this.type(type.value)}`,
    function: (type) => `${effects(type.effects, this.typeText)}(${this.types(type.parameters)}) -> ${this.type(type.result)}`,
    forall: (type) => `forall ${type.parameters.map((parameter) => typeParameter(parameter)).join(", ")}. ${this.type(type.body)}`,
    bundle: (type) => `bundle { ${type.entries.map((entry) => `${tag(entry.tag)}: ${this.type(entry.type)}`).join(", ")} }`,
    handler: (type) => `handler[${this.type(type.result)}] ${effects(type.effects, this.typeText)}for ${type.capabilities.map((item) => instance(item, this.typeText)).join(", ")}${captures(type.captures)}`,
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
    call: (expression) => `${expression.callee.kind === "name" ? expression.callee.name : this.grouped(expression.callee)}${expression.typeArguments.length === 0 ? "" : `[${this.types(expression.typeArguments)}]`}${expression.capabilityArguments.length === 0 ? "" : `{${expression.capabilityArguments.map(({ name, capability }) => `${name}: { ${capability} }`).join(", ")}}`}${this.arguments(expression.arguments)}`,
    bundleAccess: (expression) => `${this.grouped(expression.bundle)}${tag(expression.tag)}`,
    bundle: (expression) => `bundle { ${this.entries(expression.entries)} }`,
    function: (expression) => `fn${typeParameters(expression.typeParameters)} ${effects(expression.effects, this.typeText)}${this.parameters(expression.parameters)}: ${this.type(expression.result)} := ${this.expression(expression.body)}`,
    perform: (expression) => `perform ${instance(expression, this.typeText)}${tag(expression.tag)}${this.arguments(expression.arguments)}`,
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

  private declaration(declaration: Declaration): string {
    switch (declaration.kind) {
      case "typeDeclaration": { return `type ${declaration.name}${typeParameters(declaration.parameters)}${declaration.effectParameters.length === 0 ? "" : `{${declaration.effectParameters.map((row) => `..${row}`).join(", ")}}`} = ${this.type(declaration.body)}`;
      }
      case "capabilityDeclaration": { return `cap ${declaration.name}${typeParameters(declaration.parameters)} { ${declaration.entries.map((entry) => `${tag(entry.tag)}: ${this.type(entry.aborts ? withAbort(entry.type) : entry.type)}`).join(", ")} }`;
      }
      case "functionDeclaration": { return `fn ${declaration.name}${typeParameters(declaration.typeParameters)} ${effects(declaration.effects, this.typeText)}${this.parameters(declaration.parameters)}: ${this.type(declaration.result)} :=\n  ${this.expression(declaration.body)}`;
      }
      default: { return unreachable(declaration);
      }
    }
  }

  private type(type: Type): string {
    return dispatch(type, this.typeCases);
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
    return `(${parameters.map(({ name, type }) => `${name}: ${this.type(type)}`).join(", ")})`;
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
