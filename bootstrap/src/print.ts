import type { Comput, EffectReference, Parameter, Pattern, Program, Type, TypeParameter, Value } from "./syntax.ts";

const tag = (value: string): string => {
  const width = Math.max(0, ...[...value.matchAll(/`+/gu)].map(([ticks]) => ticks.length)) + 1;
  const delimiter = "`".repeat(width);
  return `${delimiter}${value}${delimiter}`;
};
const typeParameters = (parameters: readonly TypeParameter[]): string => parameters.length === 0 ? "" : `[${parameters.map(({ name, kindAnnotation }) => kindAnnotation === undefined ? name : `${name}: ${kindAnnotation}`).join(", ")}]`;
const effects = (items: readonly EffectReference[]): string => items.length === 0 ? "" : `{${items.map((item) => item.kind === "row" ? `..${item.row}` : (item.name === undefined ? item.capability : `${item.name}: ${item.capability}`)).join(", ")}} `;
const captures = (items: readonly string[]): string => items.length === 0 ? "" : ` at {${items.join(", ")}}`;

const printType = (type: Type): string => {
  switch (type.kind) {
    case "tag": { return tag(type.value);
    }
    case "tuple": { return `(${type.items.map(printType).join(", ")})`;
    }
    case "union": { return type.items.map(printType).join(" | ");
    }
    case "name": { return type.name + (type.args.length === 0 ? "" : `[${type.args.map(printType).join(", ")}]`) + (type.effectArgs === undefined ? "" : `{${effects(type.effectArgs).trimEnd().slice(1, -1)}}`);
    }
    case "mu": { return `mu ${type.name}. ${printType(type.body)}`;
    }
    case "thunk": { return `thunk ${effects(type.effects)}${printType(type.computation)}${captures(type.captures)}`;
    }
    case "return": { return `return ${printType(type.value)}`;
    }
    case "function": { return `${effects(type.effects)}(${type.parameters.map(printType).join(", ")}) -> ${printType(type.result)}`;
    }
    case "forall": { return `forall ${type.parameters.map(({ name, kindAnnotation }) => kindAnnotation === undefined ? name : `${name}: ${kindAnnotation}`).join(", ")}. ${printType(type.body)}`;
    }
    case "bundle": { return `bundle { ${type.entries.map((entry) => `${tag(entry.tag)}: ${printType(entry.type)}`).join(", ")} }`;
    }
    case "handler": { return `handler[${printType(type.result)}] ${effects(type.effects)}for ${type.capabilities.join(", ")}${captures(type.captures)}`;
    }
  }
};

const parameters = (items: readonly Parameter[]): string => `(${items.map(({ name, type }) => `${name}: ${printType(type)}`).join(", ")})`;
const pattern = (value: Pattern): string => value.kind === "capturePattern" ? value.name : (value.kind === "tagPattern" ? tag(value.value) : `(${value.items.map(pattern).join(", ")})`);
const grouped = (expression: Value | Comput): string => `{ ${printExpression(expression)} }`;
const printExpression = (expression: Value | Comput): string => {
  switch (expression.kind) {
    case "name": { return expression.name;
    }
    case "tag": { return tag(expression.value);
    }
    case "tuple": { return `(${expression.items.map((item) => printExpression(item)).join(", ")})`;
    }
    case "thunk": case "roll": case "unroll": case "force": case "return": case "dup": case "drop": { return `${expression.kind} ${grouped(expression.kind === "thunk" ? expression.body : expression.value)}`;}
    case "assertValue": case "assertComput": { return `${grouped(expression.value)} : ${printType(expression.type)}`;
    }
    case "call": { return `${expression.callee.kind === "name" ? expression.callee.name : grouped(expression.callee)}${expression.typeArguments.length === 0 ? "" : `[${expression.typeArguments.map(printType).join(", ")}]`}${expression.capabilityArguments.length === 0 ? "" : `{${expression.capabilityArguments.map(({ name, capability }) => `${name}: { ${capability} }`).join(", ")}}`}(${expression.arguments.map(grouped).join(", ")})`;
    }
    case "bundleAccess": { return `${grouped(expression.bundle)}${tag(expression.tag)}`;
    }
    case "bundle": { return `bundle { ${expression.entries.map((entry) => `${tag(entry.tag)}: ${printExpression(entry.value)}`).join(", ")} }`;
    }
    case "function": { return `fn${typeParameters(expression.typeParameters)} ${effects(expression.effects)}${parameters(expression.parameters)}: ${printType(expression.result)} := ${printExpression(expression.body)}`;
    }
    case "perform": { return `perform ${expression.capability}${tag(expression.tag)}(${expression.arguments.map(grouped).join(", ")})`;
    }
    case "let": { return `let ${expression.name} = ${printExpression(expression.value)} in ${printExpression(expression.body)}`;
    }
    case "match": { return `${grouped(expression.value)} match { ${expression.cases.map((matchCase) => `case ${pattern(matchCase.pattern)} => ${printExpression(matchCase.body)}`).join(", ")} }`;
    }
    case "join": { return `join ${expression.name}${parameters(expression.parameters)} := ${printExpression(expression.joinBody)} in ${printExpression(expression.body)}`;
    }
    case "jump": { return `jump ${expression.name}(${expression.arguments.map(grouped).join(", ")})`;
    }
    case "handler": { return `handler[${printType(expression.result)}] { ${expression.capabilities.map((capability) => `${capability.capability} { ${capability.entries.map((entry) => `${tag(entry.tag)}: ${printExpression(entry.value)}`).join(", ")} }`).join(", ")} }`;
    }
    case "with": { return `with ${expression.bindings.length === 0 ? "" : `{${expression.bindings.map(({ name, capability }) => `${name}: ${capability}`).join(", ")}} = `}${printExpression(expression.handler)} in ${printExpression(expression.body)}`;
    }
    case "abort": { return `abort ${grouped(expression.value)}`;
    }
  }
};

export const print = (program: Program): string => `${program.declarations.map((declaration) => {
  switch (declaration.kind) {
    case "typeDeclaration": { return `type ${declaration.name}${typeParameters(declaration.parameters)}${declaration.effectParameters.length === 0 ? "" : `{${declaration.effectParameters.map((row) => `..${row}`).join(", ")}}`} = ${printType(declaration.body)}`;
    }
    case "capabilityDeclaration": { return `cap ${declaration.name} { ${declaration.entries.map((entry) => `${tag(entry.tag)}: ${printType(entry.type)}`).join(", ")} }`;
    }
    case "functionDeclaration": { return `fn ${declaration.name}${typeParameters(declaration.typeParameters)} ${effects(declaration.effects)}${parameters(declaration.parameters)}: ${printType(declaration.result)} :=\n  ${printExpression(declaration.body)}`;
    }
  }
}).join("\n\n")  }\n`;
