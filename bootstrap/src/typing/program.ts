import type { CapabilityDeclaration, Declaration, FunctionDeclaration, Program, Type, TypeDeclaration } from "#src/syntax.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { validateCapabilityEntries, validateType, validateTypeParameters } from "#src/types/validate.ts";
import type { Environment } from "#src/typing/context.ts";
import type { Queries } from "#src/query.ts";
import { checkFunctions } from "#src/typing/functions.ts";
import { checkFunctionsCached } from "#src/typing/function-cache.ts";
import { fail } from "#src/diagnostic.ts";
import { isBuiltinTypeName } from "#src/types/integers.ts";
import { made } from "#src/syntax.ts";
import { validateSsaNames } from "#src/scope/ssa.ts";

type Declarations = Pick<Environment, "aliases" | "capabilities">;

const isTypeDeclaration = (declaration: Declaration): declaration is TypeDeclaration => declaration.kind === "typeDeclaration";

const isCapabilityDeclaration = (declaration: Declaration): declaration is CapabilityDeclaration => declaration.kind === "capabilityDeclaration";

const isFunctionDeclaration = (declaration: Declaration): declaration is FunctionDeclaration => declaration.kind === "functionDeclaration";

// Type and capability names are checked in program order, so the first duplicate of either kind is the one reported.
const requireUniqueTypesAndCapabilities = (declarations: readonly Declaration[]): void => {
  const seen = new Set<string>();
  for (const declaration of declarations.filter((candidate) => !isFunctionDeclaration(candidate))) {
    if (isTypeDeclaration(declaration) && isBuiltinTypeName(declaration.name)) {fail(declaration.loc, `type '${declaration.name}' shadows a built-in type`);}
    const key = `${declaration.kind}:${declaration.name}`;
    if (seen.has(key)) {fail(declaration.loc, `duplicate ${isTypeDeclaration(declaration) ? "type" : "capability"} '${declaration.name}'`);}
    seen.add(key);
    validateTypeParameters(declaration.parameters);
  }
};

const collectDeclarations = (program: Program): Declarations => {
  requireUniqueTypesAndCapabilities(program.declarations);
  return {
    aliases: new Map(program.declarations.filter((declaration) => isTypeDeclaration(declaration)).map(({ name, parameters, body }) => [name, { parameters, body }])),
    capabilities: new Map(program.declarations.filter((declaration) => isCapabilityDeclaration(declaration)).map(({ name, parameters, entries }) => [name, { parameters, entries }])),
  };
};

// A function's type as written.
const signatureOf = (declaration: FunctionDeclaration): Type => {
  const signature: Type = made({ kind: "function", aborts: declaration.aborts, effects: declaration.effects, parameters: declaration.parameters.map(({ name, type }) => ({ name, type })), result: declaration.result });
  return declaration.typeParameters.length === 0 ? signature : made({ kind: "forall", parameters: declaration.typeParameters, body: signature });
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
  const noVariables = new Set<never>();
  for (const declaration of program.declarations) {
    if (isTypeDeclaration(declaration)) {
      validateType({ ...declarations, variables: new Set(declaration.parameters.map(({ name }) => name)), capabilityVariables: noVariables, erased: noVariables }, declaration.body, declaration.place ?? { loc: declaration.loc });
    } else if (isCapabilityDeclaration(declaration)) {
      validateCapabilityEntries({ ...declarations, variables: new Set(declaration.parameters.map(({ name }) => name)), capabilityVariables: noVariables, erased: noVariables }, declaration.entries);
    }
  }
};

const assembled = (program: Program, typed: Readonly<ReadonlyMap<FunctionDeclaration, TypedFunctionDeclaration>>): TypedProgram => ({
  declarations: program.declarations.map((declaration) => {
    if (!isFunctionDeclaration(declaration)) {return declaration;}
    const checkedFunction = typed.get(declaration);
    if (checkedFunction === undefined) {throw new Error(`internal error: function '${declaration.name}' was not checked`);}
    return checkedFunction;
  }),
});

const validateSsa = (functions: readonly FunctionDeclaration[], globals: Readonly<ReadonlySet<string>>): void => {
  for (const declaration of functions) {validateSsaNames(declaration, globals);}
};

/**
 * What checking a program's functions sees, once its declarations are checked: their signatures, type aliases and caps.
 * @param {Program} program - The program.
 * @param {boolean} lmir - Whether it is LMIR.
 * @returns {object} The environment, and the program's functions in order.
 */
const environmentOf = (program: Program, lmir: boolean): { readonly environment: Environment; readonly functions: readonly FunctionDeclaration[] } => {
  const declarations = collectDeclarations(program);
  const functions = program.declarations.filter((declaration) => isFunctionDeclaration(declaration));
  const signatures = declaredSignatures(functions);
  validateDeclarationBodies(declarations, program);
  return { environment: { ...declarations, functions: signatures, lmir }, functions };
};

const checkProgram = (lmir: boolean, program: Program): TypedProgram => {
  const { environment, functions } = environmentOf(program, lmir);
  if (!lmir) {validateSsa(functions, new Set(environment.functions.keys()));}
  return assembled(program, checkFunctions(environment, functions));
};

export const check = (program: Program): TypedProgram => checkProgram(false, program);
export const checkLmir = (program: Program): TypedProgram => checkProgram(true, program);

// Checks an LMIR program as checkLmir does, for its errors alone, each function's check a query.
export const validateLmir = (program: Program, queries: Queries): void => {
  const { environment, functions } = environmentOf(program, true);
  checkFunctionsCached(environment, functions, queries);
};

export { environmentOf };
