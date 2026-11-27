import type { CapabilityDeclaration, Declaration, FunctionDeclaration, Program, Type, TypeDeclaration } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { capabilityMap, effectRowSet, effectSet } from "#src/effects/reference.ts";
import { validateCapabilityEntries, validateType, validateTypeParameters } from "#src/types/validate.ts";
import { checkerFor } from "#src/typing/infer.ts";
import { elaborateFunctionBody } from "#src/typing/function-body.ts";
import { fail } from "#src/diagnostic.ts";
import { validateSignature } from "#src/typing/function.ts";
import { validateSsaNames } from "#src/scope/ssa.ts";

type Declarations = Pick<Environment, "aliases" | "capabilities">;

interface CheckedFunction {
  readonly declaration: TypedFunctionDeclaration;
  readonly signature: Type;
}

const isTypeDeclaration = (declaration: Declaration): declaration is TypeDeclaration => declaration.kind === "typeDeclaration";

const isCapabilityDeclaration = (declaration: Declaration): declaration is CapabilityDeclaration => declaration.kind === "capabilityDeclaration";

const isFunctionDeclaration = (declaration: Declaration): declaration is FunctionDeclaration => declaration.kind === "functionDeclaration";

// Type and capability names are checked in program order, so the first duplicate of either kind is the one reported.
const requireUniqueTypesAndCapabilities = (declarations: readonly Declaration[]): void => {
  const seen = new Set<string>();
  for (const declaration of declarations.filter((candidate) => !isFunctionDeclaration(candidate))) {
    const key = `${declaration.kind}:${declaration.name}`;
    if (seen.has(key)) {fail(declaration.loc, `duplicate ${isTypeDeclaration(declaration) ? "type" : "capability"} '${declaration.name}'`);}
    seen.add(key);
    validateTypeParameters(declaration.parameters);
  }
};

const collectDeclarations = (program: Program): Declarations => {
  requireUniqueTypesAndCapabilities(program.declarations);
  return {
    aliases: new Map(program.declarations.filter((declaration) => isTypeDeclaration(declaration)).map(({ name, parameters, effectParameters, body }) => [name, { parameters, effectParameters, body }])),
    capabilities: new Map(program.declarations.filter((declaration) => isCapabilityDeclaration(declaration)).map(({ name, parameters, entries }) => [name, { parameters, entries }])),
  };
};

// A function's type as written, before its body adds the capabilities it takes from effect rows.
const signatureOf = (declaration: FunctionDeclaration): Type => {
  const signature: Type = { kind: "function", effects: declaration.effects, parameters: declaration.parameters.map(({ type }) => type), result: declaration.result, loc: declaration.loc };
  return declaration.typeParameters.length === 0 ? signature : { kind: "forall", parameters: declaration.typeParameters, body: signature, loc: declaration.loc };
};

const declaredSignatures = (functions: readonly FunctionDeclaration[]): Readonly<ReadonlyMap<string, Type>> => {
  const signatures = new Map<string, Type>();
  for (const declaration of functions) {
    if (signatures.has(declaration.name)) {fail(declaration.loc, `duplicate function '${declaration.name}'`);}
    validateTypeParameters(declaration.typeParameters);
    signatures.set(declaration.name, signatureOf(declaration));
  }
  return signatures;
};

// Alias bodies and capability operations may name only their declaration's own type parameters.
const validateDeclarationBodies = (declarations: Declarations, program: Program): void => {
  const noVariables = new Set<string>();
  for (const declaration of program.declarations) {
    if (isTypeDeclaration(declaration)) {
      validateType({ ...declarations, variables: new Set(declaration.parameters.map(({ name }) => name)), capabilityVariables: noVariables, erased: noVariables }, declaration.body);
    } else if (isCapabilityDeclaration(declaration)) {
      validateCapabilityEntries({ ...declarations, variables: new Set(declaration.parameters.map(({ name }) => name)), capabilityVariables: noVariables, erased: noVariables }, declaration.entries);
    }
  }
};

// A global function name is a value of thunk type; only a callee name forces it implicitly.
const globalsOf = (environment: Environment): Readonly<ReadonlyMap<string, Type>> => {
  const globals = new Map<string, Type>();
  for (const [name, signature] of environment.functions) {globals.set(name, { kind: "thunk", effects: [], computation: signature, captures: [], loc: signature.loc });}
  return globals;
};

const parameterValues = (declaration: FunctionDeclaration, globals: Readonly<ReadonlyMap<string, Type>>): Readonly<ReadonlyMap<string, Type>> => {
  const values = new Map(globals);
  for (const parameter of declaration.parameters) {
    if (values.has(parameter.name)) {fail(parameter.loc, `duplicate parameter '${parameter.name}'`);}
    values.set(parameter.name, parameter.type);
  }
  return values;
};

const checkFunction = (environment: Environment, declaration: FunctionDeclaration): CheckedFunction => {
  const types = new Set(declaration.typeParameters.map(({ name }) => name));
  validateSignature(environment, declaration, types);
  const globals = globalsOf(environment);
  const context: CheckContext = {
    aliases: environment.aliases,
    values: parameterValues(declaration, globals),
    globals,
    types,
    joins: new Map(),
    aborts: [],
    allowFunctionAbort: false,
    effects: effectSet(environment.aliases, declaration.effects),
    effectRows: effectRowSet(declaration.effects),
    capabilities: capabilityMap(declaration.effects),
    handledEffects: new Set(),
  };
  const elaborated = elaborateFunctionBody(declaration, context, checkerFor(environment));
  return { declaration: { ...declaration, body: elaborated.term.body }, signature: elaborated.term.type };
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
const checkFunctions = (environment: Environment, functions: readonly FunctionDeclaration[]): Pass["typed"] => {
  let pass: Pass = { functions: environment.functions, typed: new Map() };
  for (let count = 0; count <= functions.length; count += 1) {pass = checkPass({ ...environment, functions: pass.functions }, functions);}
  return pass.typed;
};

const checkProgram = (lmir: boolean, program: Program): TypedProgram => {
  const declarations = collectDeclarations(program);
  const functions = program.declarations.filter((declaration) => isFunctionDeclaration(declaration));
  const signatures = declaredSignatures(functions);
  validateDeclarationBodies(declarations, program);
  if (!lmir) {
    const globals = new Set(signatures.keys());
    for (const declaration of functions) {validateSsaNames(declaration, globals);}
  }
  const typed = checkFunctions({ ...declarations, functions: signatures, lmir }, functions);
  return {
    declarations: program.declarations.map((declaration) => {
      if (!isFunctionDeclaration(declaration)) {return declaration;}
      const checked = typed.get(declaration);
      if (checked === undefined) {throw new Error(`internal error: function '${declaration.name}' was not checked`);}
      return checked;
    }),
  };
};

export const check = (program: Program): TypedProgram => checkProgram(false, program);
export const checkLmir = (program: Program): TypedProgram => checkProgram(true, program);
