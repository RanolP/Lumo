import type { FunctionDeclaration, Program, Type } from "./syntax.ts";
import { capabilityMap, effectRowSet, effectSet, validateEffects } from "#src/effects/reference.ts";
import { checkConsumptionOrder } from "#src/linearity/consumption.ts";
import { requireLinear, usage } from "#src/linearity/usage.ts";
import { validateSsaNames } from "#src/scope/ssa.ts";
import { fail } from "#src/diagnostic.ts";
import { requireAssignable } from "#src/types/equivalence.ts";
import { isComputation } from "#src/types/normalize.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import { createEnvironment } from "#src/typing/context.ts";
import { includeRowRequirements } from "#src/effects/row.ts";
import { validateCapabilityEntries, validateType, validateTypeParameters } from "#src/types/validate.ts";
import { infer } from "#src/typing/infer.ts";

class Checker {
  private readonly environment: Environment;

  constructor(lmir = false) {
    this.environment = createEnvironment(lmir);
  }

  check(program: Program): void {
    for (const declaration of program.declarations) {
      if (declaration.kind === "typeDeclaration") {
        if (this.environment.aliases.has(declaration.name)) {fail(declaration.loc, `duplicate type '${declaration.name}'`);}
        validateTypeParameters(declaration.parameters);
        this.environment.aliases.set(declaration.name, { parameters: declaration.parameters, body: declaration.body });
      } else if (declaration.kind === "capabilityDeclaration") {
        if (this.environment.capabilities.has(declaration.name)) {fail(declaration.loc, `duplicate capability '${declaration.name}'`);}
        this.environment.capabilities.set(declaration.name, declaration.entries);
      }
    }
    for (const declaration of program.declarations) {
      if (declaration.kind !== "functionDeclaration") {continue;}
      if (this.environment.functions.has(declaration.name)) {fail(declaration.loc, `duplicate function '${declaration.name}'`);}
      validateTypeParameters(declaration.typeParameters);
      const signature: Type = {
        kind: "function",
        effects: declaration.effects,
        parameters: declaration.parameters.map((parameter) => parameter.type),
        result: declaration.result,
        loc: declaration.loc,
      };
      this.environment.functions.set(declaration.name, declaration.typeParameters.length === 0
        ? signature
        : { kind: "forall", parameters: declaration.typeParameters, body: signature, loc: declaration.loc });
    }
    for (const declaration of program.declarations) {
      if (declaration.kind === "typeDeclaration") {
        validateType(this.environment.aliases, this.environment.capabilities, declaration.body, new Set(declaration.parameters.map(({ name }) => name)));
      } else if (declaration.kind === "capabilityDeclaration") {
        validateCapabilityEntries(this.environment.aliases, this.environment.capabilities, declaration.entries, new Set());
      }
    }
    const functions = program.declarations.filter((declaration): declaration is FunctionDeclaration => declaration.kind === "functionDeclaration");
    if (!this.environment.lmir) {
      const globals = new Set(this.environment.functions.keys());
      for (const declaration of functions) {validateSsaNames(declaration, globals);}
    }
    for (let pass = 0; pass <= functions.length; pass += 1) {
      for (const declaration of functions) {this.checkFunction(declaration);}
    }
  }

  private checkFunction(declaration: FunctionDeclaration): void {
    const types = new Set(declaration.typeParameters.map(({ name }) => name));
    validateEffects(this.environment.capabilities, declaration.effects);
    const capabilityVariables = new Set(capabilityMap(declaration.effects).keys());
    for (const parameter of declaration.parameters) {validateType(this.environment.aliases, this.environment.capabilities, parameter.type, types, capabilityVariables);}
    validateType(this.environment.aliases, this.environment.capabilities, declaration.result, types, capabilityVariables);
    if (!isComputation(this.environment.aliases, declaration.result)) {fail(declaration.result.loc, "a function result must be a computation type");}
    const values = new Map(this.environment.functions);
    for (const parameter of declaration.parameters) {
      if (values.has(parameter.name)) {fail(parameter.loc, `duplicate parameter '${parameter.name}'`);}
      values.set(parameter.name, parameter.type);
    }
    const context: CheckContext = {
      values,
      types,
      joins: new Map(),
      aborts: [],
      allowFunctionAbort: false,
      effects: effectSet(declaration.effects),
      effectRows: effectRowSet(declaration.effects),
      rowRequirements: new Set(),
      capabilities: capabilityMap(declaration.effects),
    };
    const actual = infer(this.environment, declaration.body, context, declaration.result, true);
    requireAssignable(this.environment.aliases, actual, declaration.result, declaration.body.loc);
    if (!this.environment.lmir) {
      const bodyUsage = usage(declaration.body, new Set(this.environment.functions.keys()));
      for (const parameter of declaration.parameters) {requireLinear(parameter.name, bodyUsage, parameter.loc);}
      checkConsumptionOrder(declaration.body, declaration.parameters.map(({ name }) => name), new Set(this.environment.functions.keys()));
    }
    const effects = includeRowRequirements(declaration.effects, context.rowRequirements, declaration.loc);
    const signature: Type = {
      kind: "function",
      effects,
      parameters: declaration.parameters.map((parameter) => parameter.type),
      result: declaration.result,
      loc: declaration.loc,
    };
    this.environment.functions.set(declaration.name, declaration.typeParameters.length === 0
      ? signature
      : { kind: "forall", parameters: declaration.typeParameters, body: signature, loc: declaration.loc });
  }
}

export const check = (program: Program): void =>{  new Checker().check(program); };
export const checkLmir = (program: Program): void =>{  new Checker(true).check(program); };
