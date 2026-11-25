import type { FunctionDeclaration, Program, Type } from "#src/syntax.ts";
import { capabilityMap, effectRowSet, effectSet, validateEffects } from "#src/effects/reference.ts";
import { checkConsumptionOrder } from "#src/linearity/consumption.ts";
import { requireLinear, usage } from "#src/linearity/usage.ts";
import { validateSsaNames } from "#src/scope/ssa.ts";
import { fail } from "#src/diagnostic.ts";
import { isComputation } from "#src/types/normalize.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import { createEnvironment } from "#src/typing/context.ts";
import { includeRowRequirements } from "#src/effects/row.ts";
import { validateCapabilityEntries, validateType, validateTypeParameters, validateValueType } from "#src/types/validate.ts";
import { check_c } from "#src/typing/infer.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";

const checkFunction = (environment: Environment, declaration: FunctionDeclaration): TypedFunctionDeclaration => {
  const types = new Set(declaration.typeParameters.map(({ name }) => name));
  validateEffects(environment.capabilities, declaration.effects);
  const capabilityVariables = new Set(capabilityMap(declaration.effects).keys());
  for (const parameter of declaration.parameters) {validateValueType(environment.aliases, environment.capabilities, parameter.type, types, capabilityVariables, "function parameters must be value types");}
  validateType(environment.aliases, environment.capabilities, declaration.result, types, capabilityVariables);
  if (!isComputation(environment.aliases, declaration.result)) {fail(declaration.result.loc, "a function result must be a computation type");}
  // A global function name is a value of thunk type; only a callee name forces it implicitly.
  const globals = new Map<string, Type>([...environment.functions].map(([name, signature]) => [name, { kind: "thunk", effects: [], computation: signature, captures: [], loc: signature.loc }]));
  const values = new Map(globals);
  for (const parameter of declaration.parameters) {
    if (values.has(parameter.name)) {fail(parameter.loc, `duplicate parameter '${parameter.name}'`);}
    values.set(parameter.name, parameter.type);
  }
  const context: CheckContext = {
    values,
    globals,
    types,
    joins: new Map(),
    aborts: [],
    allowFunctionAbort: false,
    effects: effectSet(declaration.effects),
    effectRows: effectRowSet(declaration.effects),
    rowRequirements: new Set(),
    capabilities: capabilityMap(declaration.effects),
  };
  const body = check_c(environment, declaration.body, context, declaration.result, true);
  if (!environment.lmir) {
    const bodyUsage = usage(declaration.body, new Set(environment.functions.keys()));
    for (const parameter of declaration.parameters) {requireLinear(parameter.name, bodyUsage, parameter.loc);}
    checkConsumptionOrder(declaration.body, declaration.parameters.map(({ name }) => name), new Set(environment.functions.keys()));
  }
  const effects = includeRowRequirements(declaration.effects, context.rowRequirements, declaration.loc);
  const signature: Type = {
    kind: "function",
    effects,
    parameters: declaration.parameters.map((parameter) => parameter.type),
    result: declaration.result,
    loc: declaration.loc,
  };
  environment.functions.set(declaration.name, declaration.typeParameters.length === 0
    ? signature
    : { kind: "forall", parameters: declaration.typeParameters, body: signature, loc: declaration.loc });
  return { ...declaration, body };
};

const checkProgram = (environment: Environment, program: Program): TypedProgram => {
  for (const declaration of program.declarations) {
    if (declaration.kind === "typeDeclaration") {
      if (environment.aliases.has(declaration.name)) {fail(declaration.loc, `duplicate type '${declaration.name}'`);}
      validateTypeParameters(declaration.parameters);
      environment.aliases.set(declaration.name, { parameters: declaration.parameters, effectParameters: declaration.effectParameters, body: declaration.body });
    } else if (declaration.kind === "capabilityDeclaration") {
      if (environment.capabilities.has(declaration.name)) {fail(declaration.loc, `duplicate capability '${declaration.name}'`);}
      environment.capabilities.set(declaration.name, declaration.entries);
    }
  }
  for (const declaration of program.declarations) {
    if (declaration.kind !== "functionDeclaration") {continue;}
    if (environment.functions.has(declaration.name)) {fail(declaration.loc, `duplicate function '${declaration.name}'`);}
    validateTypeParameters(declaration.typeParameters);
    const signature: Type = {
      kind: "function",
      effects: declaration.effects,
      parameters: declaration.parameters.map((parameter) => parameter.type),
      result: declaration.result,
      loc: declaration.loc,
    };
    environment.functions.set(declaration.name, declaration.typeParameters.length === 0
      ? signature
      : { kind: "forall", parameters: declaration.typeParameters, body: signature, loc: declaration.loc });
  }
  for (const declaration of program.declarations) {
    if (declaration.kind === "typeDeclaration") {
      validateType(environment.aliases, environment.capabilities, declaration.body, new Set(declaration.parameters.map(({ name }) => name)));
    } else if (declaration.kind === "capabilityDeclaration") {
      validateCapabilityEntries(environment.aliases, environment.capabilities, declaration.entries, new Set());
    }
  }
  const functions = program.declarations.filter((declaration): declaration is FunctionDeclaration => declaration.kind === "functionDeclaration");
  if (!environment.lmir) {
    const globals = new Set(environment.functions.keys());
    for (const declaration of functions) {validateSsaNames(declaration, globals);}
  }
  // Effect rows settle over repeated passes; the last pass elaborates against the settled signatures.
  let typed = new Map<FunctionDeclaration, TypedFunctionDeclaration>();
  for (let pass = 0; pass <= functions.length; pass += 1) {
    typed = new Map(functions.map((declaration) => [declaration, checkFunction(environment, declaration)]));
  }
  return {
    declarations: program.declarations.map((declaration) => {
      if (declaration.kind !== "functionDeclaration") {return declaration;}
      const checked = typed.get(declaration);
      if (checked === undefined) {throw new Error(`internal error: function '${declaration.name}' was not checked`);}
      return checked;
    }),
  };
};

export const check = (program: Program): TypedProgram => checkProgram(createEnvironment(false), program);
export const checkLmir = (program: Program): TypedProgram => checkProgram(createEnvironment(true), program);
