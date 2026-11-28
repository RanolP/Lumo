import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { FunctionDeclaration, Type } from "#src/syntax.ts";
import { capabilityMap, effectRowSet, effectSet } from "#src/effects/reference.ts";
import { computationParameters, receivedValues } from "#src/typing/parameters.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { TypedFunctionDeclaration } from "#src/typing/typed.ts";
import { checkerFor } from "#src/typing/infer.ts";
import { elaborateFunctionBody } from "#src/typing/function-body.ts";
import { fail } from "#src/diagnostic.ts";
import { validateSignature } from "#src/typing/function.ts";

interface CheckedFunction {
  readonly declaration: TypedFunctionDeclaration;
  readonly signature: Type;
}

// A global function name is a value of thunk type; only a callee name forces it implicitly.
const globalsOf = (environment: Environment): Readonly<ReadonlyMap<string, Type>> => {
  const globals = new Map<string, Type>();
  for (const [name, signature] of environment.functions) {globals.set(name, { kind: "thunk", effects: [], computation: signature, captures: [], loc: signature.loc });}
  return globals;
};

const parameterValues = (declaration: FunctionDeclaration, scene: { readonly aliases: Aliases; readonly globals: Readonly<ReadonlyMap<string, Type>> }): Readonly<ReadonlyMap<string, Type>> => {
  const values = new Map(scene.globals);
  for (const [name, type] of receivedValues(declaration.parameters, { aliases: scene.aliases, values, clauses: [] })) {
    const parameter = declaration.parameters.find((candidate) => candidate.name === name);
    if (values.has(name) && parameter !== undefined) {fail(parameter.loc, `duplicate parameter '${name}'`);}
    values.set(name, type);
  }
  return values;
};

const checkFunction = (environment: Environment, declaration: FunctionDeclaration): CheckedFunction => {
  const types = new Set(declaration.typeParameters.map(({ name }) => name));
  validateSignature(environment, declaration, { variables: types, erased: new Set() });
  const globals = globalsOf(environment);
  const context: CheckContext = {
    aliases: environment.aliases,
    values: parameterValues(declaration, { aliases: environment.aliases, globals }),
    globals,
    computations: new Set(computationParameters(environment.aliases, declaration.parameters)),
    types,
    erased: new Set(),
    joins: new Map(),
    aborts: [],
    clauses: [],
    allowFunctionAbort: false,
    abortForbidden: undefined,
    effects: effectSet(environment.aliases, declaration.effects),
    effectRows: effectRowSet(declaration.effects),
    capabilities: capabilityMap(declaration.effects),
    evidence: new Map(),
  };
  const elaborated = elaborateFunctionBody(declaration, context, checkerFor(environment));
  return { declaration: { ...declaration, body: elaborated.term.body, evidenceKeys: elaborated.term.evidenceKeys }, signature: elaborated.term.type };
};

interface Pass {
  readonly functions: Readonly<ReadonlyMap<string, Type>>;
  readonly typed: Readonly<ReadonlyMap<FunctionDeclaration, TypedFunctionDeclaration>>;
}

// Each function is checked against the signatures settled so far, its own included once it is checked.
const checkPass = (environment: Environment, functions: readonly FunctionDeclaration[]): Pass => {
  const signatures = new Map(environment.functions);
  const typed = new Map<FunctionDeclaration, TypedFunctionDeclaration>();
  for (const declaration of functions) {
    const checked = checkFunction({ ...environment, functions: signatures }, declaration);
    signatures.set(declaration.name, checked.signature);
    typed.set(declaration, checked.declaration);
  }
  return { functions: signatures, typed };
};

// Effect rows settle over repeated passes; the last pass elaborates against the settled signatures.
export const checkFunctions = (environment: Environment, functions: readonly FunctionDeclaration[]): Pass["typed"] => {
  let pass: Pass = { functions: environment.functions, typed: new Map() };
  for (let count = 0; count <= functions.length; count += 1) {pass = checkPass({ ...environment, functions: pass.functions }, functions);}
  return pass.typed;
};

