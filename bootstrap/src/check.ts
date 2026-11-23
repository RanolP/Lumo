import type * as Syntax from "./syntax.ts";

export class LtirTypeError extends Error {
  readonly loc: Syntax.Loc;

  constructor(loc: Syntax.Loc, message: string) {
    super(`${loc.line}:${loc.column}: ${message}`);
    this.name = "LtirTypeError";
    this.loc = loc;
  }
}

interface Alias {
  parameters: Syntax.TypeParameter[];
  body: Syntax.Type;
}

interface CheckContext {
  values: Map<string, Syntax.Type>;
  types: Set<string>;
  joins: Map<string, JoinInfo>;
  aborts: Syntax.Type[];
  allowFunctionAbort: boolean;
  effects: Set<string>;
  effectRows: Set<string>;
  rowRequirements: Set<string>;
  capabilities: Map<string, string>;
  inferredEffects?: Map<string, Syntax.CapabilityReference>;
  handledEffects?: Set<string>;
}

interface JoinInfo {
  parameters: Syntax.Parameter[];
  result?: Syntax.Type;
}

type ValuePosition = "general" | "callee" | "argument" | "bundleAccess" | "linear";

const neverType = (loc: Syntax.Loc): Syntax.Type => ({ kind: "name", name: "$never", args: [], loc });
const isCapabilityReference = (effect: Syntax.EffectReference): effect is Syntax.CapabilityReference => "capability" in effect;

class Checker {
  private readonly aliases = new Map<string, Alias>();
  private readonly functions = new Map<string, Syntax.Type>();
  private readonly capabilities = new Map<string, Syntax.BundleTypeEntry[]>();
  private readonly lmir: boolean;

  constructor(lmir = false) {
    this.lmir = lmir;
  }

  check(program: Syntax.Program): void {
    for (const declaration of program.declarations) {
      if (declaration.kind === "typeDeclaration") {
        if (this.aliases.has(declaration.name)) this.fail(declaration.loc, `duplicate type '${declaration.name}'`);
        this.validateTypeParameters(declaration.parameters);
        this.aliases.set(declaration.name, { parameters: declaration.parameters, body: declaration.body });
      } else if (declaration.kind === "capabilityDeclaration") {
        if (this.capabilities.has(declaration.name)) this.fail(declaration.loc, `duplicate capability '${declaration.name}'`);
        this.capabilities.set(declaration.name, declaration.entries);
      }
    }
    for (const declaration of program.declarations) {
      if (declaration.kind !== "functionDeclaration") continue;
      if (this.functions.has(declaration.name)) this.fail(declaration.loc, `duplicate function '${declaration.name}'`);
      this.validateTypeParameters(declaration.typeParameters);
      const signature: Syntax.Type = {
        kind: "function",
        effects: declaration.effects,
        parameters: declaration.parameters.map((parameter) => parameter.type),
        result: declaration.result,
        loc: declaration.loc,
      };
      this.functions.set(declaration.name, declaration.typeParameters.length === 0
        ? signature
        : { kind: "forall", parameters: declaration.typeParameters, body: signature, loc: declaration.loc });
    }
    for (const declaration of program.declarations) {
      if (declaration.kind === "typeDeclaration") {
        this.validateType(declaration.body, new Set(declaration.parameters.map(({ name }) => name)));
      } else if (declaration.kind === "capabilityDeclaration") {
        this.validateCapabilityEntries(declaration.entries, new Set());
      }
    }
    const functions = program.declarations.filter((declaration): declaration is Syntax.FunctionDeclaration => declaration.kind === "functionDeclaration");
    if (!this.lmir) {
      const globals = new Set(this.functions.keys());
      for (const declaration of functions) this.validateSsaNames(declaration, globals);
    }
    for (let pass = 0; pass <= functions.length; pass += 1) {
      for (const declaration of functions) this.checkFunction(declaration);
    }
  }

  private checkFunction(declaration: Syntax.FunctionDeclaration): void {
    const types = new Set(declaration.typeParameters.map(({ name }) => name));
    this.validateEffects(declaration.effects, types);
    const capabilityVariables = new Set(this.capabilityMap(declaration.effects).keys());
    for (const parameter of declaration.parameters) this.validateType(parameter.type, types, capabilityVariables);
    this.validateType(declaration.result, types, capabilityVariables);
    if (!this.isComputation(declaration.result)) this.fail(declaration.result.loc, "a function result must be a computation type");
    const values = new Map(this.functions);
    for (const parameter of declaration.parameters) {
      if (values.has(parameter.name)) this.fail(parameter.loc, `duplicate parameter '${parameter.name}'`);
      values.set(parameter.name, parameter.type);
    }
    const context: CheckContext = {
      values,
      types,
      joins: new Map(),
      aborts: [],
      allowFunctionAbort: false,
      effects: this.effectSet(declaration.effects),
      effectRows: this.effectRowSet(declaration.effects),
      rowRequirements: new Set(),
      capabilities: this.capabilityMap(declaration.effects),
    };
    const actual = this.infer(declaration.body, context, declaration.result, true);
    this.requireAssignable(actual, declaration.result, declaration.body.loc);
    if (!this.lmir) {
      const usage = this.usage(declaration.body, new Set(this.functions.keys()));
      for (const parameter of declaration.parameters) this.requireLinear(parameter.name, usage, parameter.loc);
      this.checkConsumptionOrder(declaration.body, declaration.parameters.map(({ name }) => name), new Set(this.functions.keys()));
    }
    const effects = this.includeRowRequirements(declaration.effects, context.rowRequirements, declaration.loc);
    const signature: Syntax.Type = {
      kind: "function",
      effects,
      parameters: declaration.parameters.map((parameter) => parameter.type),
      result: declaration.result,
      loc: declaration.loc,
    };
    this.functions.set(declaration.name, declaration.typeParameters.length === 0
      ? signature
      : { kind: "forall", parameters: declaration.typeParameters, body: signature, loc: declaration.loc });
  }

  private validateTypeParameters(parameters: Syntax.TypeParameter[]): void {
    const names = new Set<string>();
    for (const parameter of parameters) {
      if (names.has(parameter.name)) this.fail(parameter.loc, `duplicate type parameter '${parameter.name}'`);
      names.add(parameter.name);
      if (parameter.kindAnnotation !== undefined && parameter.kindAnnotation !== "*") {
        this.fail(parameter.loc, `unsupported kind annotation '${parameter.kindAnnotation}'; v0.1-pre-bootstrap supports only '*'`);
      }
    }
  }

  private validateEffects(effects: Syntax.EffectReference[], _variables: Set<string>): void {
    const names = new Set<string>();
    for (const effect of effects) {
      if ("row" in effect) continue;
      const key = effect.name ?? effect.capability;
      if (names.has(key)) this.fail(effect.loc, `duplicate capability '${key}'`);
      names.add(key);
      if (!this.capabilities.has(effect.capability)) this.fail(effect.loc, `unknown capability '${effect.capability}'`);
    }
  }

  private validateCapabilityEntries(entries: Syntax.BundleTypeEntry[], variables: Set<string>): void {
    const tags = new Set<string>();
    for (const entry of entries) {
      if (tags.has(entry.tag)) this.fail(entry.loc, `duplicate operation '${entry.tag}'`);
      tags.add(entry.tag);
      this.validateType(entry.type, variables);
      const type = this.normalize(entry.type);
      if (type.kind !== "function" && type.kind !== "forall") this.fail(entry.loc, "capability operations must have function types");
    }
  }

  private effectSet(effects: Syntax.EffectReference[]): Set<string> {
    return new Set(effects.flatMap((effect) => "row" in effect || effect.name !== undefined ? [] : [effect.capability]));
  }

  private effectRowSet(effects: Syntax.EffectReference[]): Set<string> {
    return new Set(effects.flatMap((effect) => "row" in effect ? [effect.row] : []));
  }

  private capabilityMap(effects: Syntax.EffectReference[]): Map<string, string> {
    return new Map(effects.flatMap((effect) => "row" in effect || effect.name === undefined ? [] : [[effect.name, effect.capability]]));
  }

  private validateType(type: Syntax.Type, variables: Set<string>, capabilityVariables = new Set<string>()): void {
    switch (type.kind) {
      case "tag": return;
      case "tuple":
      case "union":
        for (const item of type.items) this.validateType(item, variables, capabilityVariables);
        return;
      case "name": {
        if (type.name === "Int" || type.name === "String" || type.name === "$never" || variables.has(type.name)) {
          if (type.args.length > 0) this.fail(type.loc, `type '${type.name}' does not take arguments`);
          return;
        }
        const alias = this.aliases.get(type.name);
        if (alias === undefined) this.fail(type.loc, `unknown type '${type.name}'`);
        if (alias.parameters.length !== type.args.length) {
          this.fail(type.loc, `type '${type.name}' expects ${alias.parameters.length} argument(s), found ${type.args.length}`);
        }
        for (const argument of type.args) this.validateType(argument, variables, capabilityVariables);
        return;
      }
      case "mu": {
        const nested = new Set(variables);
        nested.add(type.name);
        this.validateType(type.body, nested, capabilityVariables);
        return;
      }
      case "thunk":
        this.validateEffects(type.effects, variables);
        this.validateType(type.computation, variables, capabilityVariables);
        if (!this.isComputation(type.computation)) this.fail(type.loc, "thunk requires a computation type");
        for (const capture of type.captures) {
          if (!capabilityVariables.has(capture)) this.fail(type.loc, `capability variable '${capture}' in capture set is not in scope`);
        }
        return;
      case "return":
        this.validateType(type.value, variables, capabilityVariables);
        if (this.isComputation(type.value)) this.fail(type.value.loc, "return requires a value type");
        return;
      case "function":
        this.validateEffects(type.effects, variables);
        const nestedCapabilities = new Set(capabilityVariables);
        for (const effect of type.effects) if (isCapabilityReference(effect) && effect.name !== undefined) nestedCapabilities.add(effect.name);
        for (const parameter of type.parameters) {
          this.validateType(parameter, variables, nestedCapabilities);
          const normalizedParameter = this.normalize(parameter);
          if (normalizedParameter.kind === "return" || normalizedParameter.kind === "handler") this.fail(parameter.loc, "function parameters must be value types");
        }
        this.validateType(type.result, variables, nestedCapabilities);
        if (!this.isComputation(type.result)) this.fail(type.result.loc, "function result must be a computation type");
        return;
      case "forall": {
        this.validateTypeParameters(type.parameters);
        const nested = new Set(variables);
        for (const parameter of type.parameters) nested.add(parameter.name);
        this.validateType(type.body, nested, capabilityVariables);
        if (!this.isComputation(type.body)) this.fail(type.body.loc, "forall must quantify a computation type");
        return;
      }
      case "bundle":
        for (const entry of type.entries) {
          this.validateType(entry.type, variables, capabilityVariables);
          const normalized = this.normalize(entry.type);
          if (normalized.kind !== "function" && normalized.kind !== "forall") {
            this.fail(entry.loc, "bundle entries must have function types");
          }
        }
        return;
      case "handler":
        this.validateType(type.result, variables, capabilityVariables);
        if (this.isComputation(type.result)) this.fail(type.result.loc, "handler result must be a value type");
        this.validateEffects(type.effects, variables);
        for (const capability of type.capabilities) if (!this.capabilities.has(capability)) this.fail(type.loc, `unknown capability '${capability}'`);
        for (const capture of type.captures) {
          if (!capabilityVariables.has(capture)) this.fail(type.loc, `capability variable '${capture}' in capture set is not in scope`);
        }
    }
  }

  private isComputation(type: Syntax.Type): boolean {
    const normalized = this.normalize(type);
    return normalized.kind === "return" || normalized.kind === "function" || normalized.kind === "forall" || normalized.kind === "handler";
  }

  private normalize(type: Syntax.Type, depth = 0): Syntax.Type {
    if (depth > 64) this.fail(type.loc, "type alias expansion is too deep");
    if (type.kind !== "name") return type;
    const alias = this.aliases.get(type.name);
    if (alias === undefined) return type;
    const substitutions = new Map<string, Syntax.Type>();
    alias.parameters.forEach((parameter, index) => substitutions.set(parameter.name, this.element(type.args, index, type.loc)));
    return this.normalize(this.substitute(alias.body, substitutions), depth + 1);
  }

  private substitute(type: Syntax.Type, substitutions: Map<string, Syntax.Type>): Syntax.Type {
    switch (type.kind) {
      case "tag": return type;
      case "name": {
        if (type.args.length === 0) {
          const replacement = substitutions.get(type.name);
          if (replacement !== undefined) return replacement;
        }
        return { ...type, args: type.args.map((argument) => this.substitute(argument, substitutions)) };
      }
      case "tuple": return { ...type, items: type.items.map((item) => this.substitute(item, substitutions)) };
      case "union": return { ...type, items: type.items.map((item) => this.substitute(item, substitutions)) };
      case "thunk": return {
        ...type,
        computation: this.substitute(type.computation, substitutions),
      };
      case "return": return { ...type, value: this.substitute(type.value, substitutions) };
      case "function": return {
        ...type,
        parameters: type.parameters.map((parameter) => this.substitute(parameter, substitutions)),
        result: this.substitute(type.result, substitutions),
      };
      case "bundle": return { ...type, entries: type.entries.map((entry) => ({ ...entry, type: this.substitute(entry.type, substitutions) })) };
      case "handler": return {
        ...type,
        result: this.substitute(type.result, substitutions),
      };
      case "mu": {
        const nested = new Map(substitutions);
        nested.delete(type.name);
        const free = this.substitutionFreeVariables(nested);
        if (!free.has(type.name)) return { ...type, body: this.substitute(type.body, nested) };
        const fresh = this.freshTypeName(type.name, type.body, nested);
        return { ...type, name: fresh, body: this.substitute(this.renameTypeVariable(type.body, type.name, fresh), nested) };
      }
      case "forall": {
        const nested = new Map(substitutions);
        for (const parameter of type.parameters) nested.delete(parameter.name);
        let body = type.body;
        const parameters = type.parameters.map((parameter) => ({ ...parameter }));
        const free = this.substitutionFreeVariables(nested);
        for (const parameter of parameters) {
          if (!free.has(parameter.name)) continue;
          const fresh = this.freshTypeName(parameter.name, body, nested);
          body = this.renameTypeVariable(body, parameter.name, fresh);
          parameter.name = fresh;
        }
        return { ...type, parameters, body: this.substitute(body, nested) };
      }
    }
  }

  private substitutionFreeVariables(substitutions: Map<string, Syntax.Type>): Set<string> {
    const result = new Set<string>();
    for (const replacement of substitutions.values()) this.collectFreeTypeVariables(replacement, new Set(), result);
    return result;
  }

  private collectFreeTypeVariables(type: Syntax.Type, bound: Set<string>, result: Set<string>): void {
    if (type.kind === "name") {
      if (!bound.has(type.name) && type.name !== "Int" && type.name !== "String") result.add(type.name);
      for (const argument of type.args) this.collectFreeTypeVariables(argument, bound, result);
      return;
    }
    if (type.kind === "tag") return;
    if (type.kind === "mu") {
      this.collectFreeTypeVariables(type.body, new Set([...bound, type.name]), result);
      return;
    }
    if (type.kind === "forall") {
      this.collectFreeTypeVariables(type.body, new Set([...bound, ...type.parameters.map(({ name }) => name)]), result);
      return;
    }
    if (type.kind === "tuple" || type.kind === "union") for (const item of type.items) this.collectFreeTypeVariables(item, bound, result);
    else if (type.kind === "thunk") {
      this.collectFreeTypeVariables(type.computation, bound, result);
    }
    else if (type.kind === "return") this.collectFreeTypeVariables(type.value, bound, result);
    else if (type.kind === "function") {
      for (const parameter of type.parameters) this.collectFreeTypeVariables(parameter, bound, result);
      this.collectFreeTypeVariables(type.result, bound, result);
    } else if (type.kind === "bundle") for (const entry of type.entries) this.collectFreeTypeVariables(entry.type, bound, result);
    else if (type.kind === "handler") {
      this.collectFreeTypeVariables(type.result, bound, result);
    }
  }

  private freshTypeName(base: string, body: Syntax.Type, substitutions: Map<string, Syntax.Type>): string {
    const used = new Set<string>(substitutions.keys());
    this.collectFreeTypeVariables(body, new Set(), used);
    for (const replacement of substitutions.values()) this.collectFreeTypeVariables(replacement, new Set(), used);
    let index = 0;
    while (used.has(`${base}$${index}`)) index += 1;
    return `${base}$${index}`;
  }

  private renameTypeVariable(type: Syntax.Type, from: string, to: string): Syntax.Type {
    if (type.kind === "name") return { ...type, name: type.name === from ? to : type.name, args: type.args.map((item) => this.renameTypeVariable(item, from, to)) };
    if (type.kind === "tag") return type;
    if (type.kind === "mu") return type.name === from ? type : { ...type, body: this.renameTypeVariable(type.body, from, to) };
    if (type.kind === "forall") return type.parameters.some(({ name }) => name === from) ? type : { ...type, body: this.renameTypeVariable(type.body, from, to) };
    if (type.kind === "tuple" || type.kind === "union") return { ...type, items: type.items.map((item) => this.renameTypeVariable(item, from, to)) };
    if (type.kind === "thunk") return {
      ...type,
      computation: this.renameTypeVariable(type.computation, from, to),
    };
    if (type.kind === "return") return { ...type, value: this.renameTypeVariable(type.value, from, to) };
    if (type.kind === "function") return {
      ...type,
      parameters: type.parameters.map((item) => this.renameTypeVariable(item, from, to)),
      result: this.renameTypeVariable(type.result, from, to),
    };
    if (type.kind === "bundle") return { ...type, entries: type.entries.map((entry) => ({ ...entry, type: this.renameTypeVariable(entry.type, from, to) })) };
    return {
      ...type,
      result: this.renameTypeVariable(type.result, from, to),
    };
  }

  private instantiate(type: Syntax.Type, arguments_: Syntax.Type[], loc: Syntax.Loc): Syntax.Type {
    const normalized = this.normalize(type);
    if (normalized.kind !== "forall") {
      if (arguments_.length > 0) this.fail(loc, "type arguments were supplied to a non-polymorphic function");
      return normalized;
    }
    if (normalized.parameters.length !== arguments_.length) {
      this.fail(loc, `function expects ${normalized.parameters.length} type argument(s), found ${arguments_.length}`);
    }
    const substitutions = new Map<string, Syntax.Type>();
    normalized.parameters.forEach((parameter, index) => substitutions.set(parameter.name, this.element(arguments_, index, loc)));
    return this.substitute(normalized.body, substitutions);
  }

  private infer(expression: Syntax.Expr, context: CheckContext, expected?: Syntax.Type, tail = false, position: ValuePosition = "general"): Syntax.Type {
    switch (expression.kind) {
      case "name": {
        const type = context.values.get(expression.name);
        if (type === undefined) this.fail(expression.loc, `unknown value '${expression.name}'`);
        return type;
      }
      case "tag": {
        const exact: Syntax.Type = { kind: "tag", value: expression.value, loc: expression.loc };
        if (expected !== undefined && this.assignable(exact, expected)) return expected;
        return exact;
      }
      case "tuple": {
        const expectedTuple = expected === undefined ? undefined : this.normalize(expected);
        const targetItems = expectedTuple?.kind === "tuple" ? expectedTuple.items : [];
        const tuple: Syntax.Type = {
          kind: "tuple",
          items: expression.items.map((item, index) => this.infer(item, context, targetItems[index])),
          loc: expression.loc,
        };
        return tuple;
      }
      case "thunk": {
        const target = expected === undefined ? undefined : this.normalize(expected);
        const expectedThunk = target?.kind === "thunk" ? target : undefined;
        let effects = expectedThunk?.effects;
        if (effects === undefined) {
          const inferredEffects = new Map<string, Syntax.CapabilityReference>();
          this.infer(expression.body, {
            ...context,
            joins: new Map(),
            aborts: [],
            allowFunctionAbort: false,
            inferredEffects,
            handledEffects: new Set(),
          }, undefined, true);
          effects = [...inferredEffects.values()];
        }
        const rowRequirements = new Set<string>();
        const computation = this.infer(expression.body, {
          ...context,
          joins: new Map(),
          aborts: [],
          allowFunctionAbort: false,
          effects: this.effectSet(effects),
          effectRows: this.effectRowSet(effects),
          rowRequirements,
          inferredEffects: undefined,
          handledEffects: undefined,
        }, undefined, true);
        effects = this.includeRowRequirements(effects, rowRequirements, expression.loc);
        const captures = [...this.capabilityCaptures(expression.body, context.capabilities)];
        return { kind: "thunk", effects, computation, captures, loc: expression.loc };
      }
      case "force": {
        const type = this.normalize(this.infer(expression.value, context, undefined, false, "callee"));
        if (type.kind !== "thunk") this.fail(expression.loc, "force requires a thunk");
        this.requireEffects(type.effects, context, expression.loc);
        expression.mayAbort = type.effects.length > 0;
        return type.computation;
      }
      case "return": {
        const target = expected === undefined ? undefined : this.normalize(expected);
        const valueType = this.infer(expression.value, context, target?.kind === "return" ? target.value : undefined);
        return { kind: "return", value: valueType, loc: expression.loc };
      }
      case "roll": {
        if (expected === undefined) this.fail(expression.loc, "roll requires a target type assertion");
        const target = this.normalize(expected);
        if (target.kind !== "mu") this.fail(expression.loc, "roll target must be an iso-recursive mu type");
        const unfolded = this.substitute(target.body, new Map([[target.name, target]]));
        this.requireAssignable(this.infer(expression.value, context, unfolded), unfolded, expression.value.loc);
        return expected;
      }
      case "unroll": {
        const source = this.normalize(this.infer(expression.value, context));
        if (source.kind !== "mu") this.fail(expression.loc, "unroll requires an iso-recursive mu value");
        return this.substitute(source.body, new Map([[source.name, source]]));
      }
      case "dup": {
        if (this.lmir) this.fail(expression.loc, `${expression.kind} is not part of LMIR`);
        if (expression.value.kind !== "name") this.fail(expression.loc, "dup requires a linear variable name");
        const value = this.infer(expression.value, context, undefined, false, "linear");
        return { kind: "return", value, loc: expression.loc };
      }
      case "drop": {
        if (this.lmir) this.fail(expression.loc, `${expression.kind} is not part of LMIR`);
        this.infer(expression.value, context, undefined, false, "linear");
        return { kind: "return", value: { kind: "tuple", items: [], loc: expression.loc }, loc: expression.loc };
      }
      case "assert": {
        this.validateType(expression.type, context.types, new Set(context.capabilities.keys()));
        const actual = this.infer(expression.value, context, expression.type, tail, position);
        this.requireAssignable(actual, expression.type, expression.loc);
        return expression.type;
      }
      case "call": {
        let callee = this.infer(expression.callee, context, undefined, false, "callee");
        callee = this.instantiate(callee, expression.typeArguments, expression.loc);
        callee = this.normalize(callee);
        if (callee.kind !== "function") this.fail(expression.loc, "only a function can be applied");
        const originalCallee = callee;
        if (originalCallee.parameters.length !== expression.arguments.length) {
          this.fail(expression.loc, `function expects ${originalCallee.parameters.length} argument(s), found ${expression.arguments.length}`);
        }
        const argumentTypes = expression.arguments.map((argument, index) => {
          const parameter = this.element(originalCallee.parameters, index, expression.loc);
          const argumentType = this.infer(argument, context, parameter, false, "argument");
          if (this.normalize(argumentType).kind === "handler") this.fail(argument.loc, "handlers can only be installed by with");
          return argumentType;
        });
        callee = this.normalize(this.instantiateEffectRows(originalCallee, this.availableEffects(context, expression.loc)));
        if (callee.kind !== "function") throw new Error("internal error: effect-row substitution changed a function type");
        this.requireEffects(callee.effects, context, expression.loc);
        expression.mayAbort = callee.effects.length > 0;
        const named = callee.effects.filter((effect): effect is Syntax.CapabilityReference & { name: string } => isCapabilityReference(effect) && effect.name !== undefined);
        if (named.length !== expression.capabilityArguments.length) {
          this.fail(expression.loc, `function expects ${named.length} named capability argument(s), found ${expression.capabilityArguments.length}`);
        }
        for (const parameter of named) {
          const argument = expression.capabilityArguments.find(({ name }) => name === parameter.name);
          if (argument === undefined) this.fail(expression.loc, `missing named capability argument '${parameter.name}'`);
          if (argument.value.kind !== "name") this.fail(argument.loc, "a named capability argument must be a capability variable");
          const capability = context.capabilities.get(argument.value.name);
          if (capability === undefined) this.fail(argument.loc, `unknown capability variable '${argument.value.name}'`);
          if (capability !== parameter.capability) this.fail(argument.loc, `capability '${argument.value.name}' has type ${capability}, expected ${parameter.capability}`);
        }
        expression.arguments.forEach((argument, index) => {
          const parameter = this.element(callee.parameters, index, expression.loc);
          this.requireAssignable(this.element(argumentTypes, index, expression.loc), parameter, argument.loc);
        });
        return callee.result;
      }
      case "perform": {
        const namedCapability = context.capabilities.get(expression.capability);
        const capability = namedCapability ?? expression.capability;
        const entries = this.capabilities.get(capability);
        if (entries === undefined) this.fail(expression.loc, `unknown capability '${capability}'`);
        if (namedCapability === undefined && !context.effects.has(capability)) {
          if (context.effectRows.size === 0) this.fail(expression.loc, `capability '${capability}' is not available`);
          context.rowRequirements.add(capability);
        }
        if (namedCapability === undefined && !context.handledEffects?.has(capability)) {
          context.inferredEffects?.set(capability, { capability, loc: expression.loc });
        }
        const effect = entries.find(({ tag }) => tag === expression.tag)?.type;
        if (effect === undefined) this.fail(expression.loc, `capability '${capability}' has no operation '${expression.tag}'`);
        const operation = this.normalize(this.instantiate(effect, [], expression.loc));
        if (operation.kind !== "function") this.fail(expression.loc, "a polymorphic effect requires explicit type arguments");
        if (operation.parameters.length !== expression.arguments.length) {
          this.fail(expression.loc, `operation '${capability}\`${expression.tag}' expects ${operation.parameters.length} argument(s), found ${expression.arguments.length}`);
        }
        const argumentTypes = expression.arguments.map((argument, index) => {
          const parameter = this.element(operation.parameters, index, expression.loc);
          return this.infer(argument, context, parameter, false, "argument");
        });
        const instantiated = this.normalize(this.instantiateEffectRows(operation, this.availableEffects(context, expression.loc)));
        if (instantiated.kind !== "function") throw new Error("internal error: effect-row substitution changed an operation type");
        this.requireEffects(instantiated.effects, context, expression.loc);
        expression.operationEffects = instantiated.effects;
        expression.mayAbort = true;
        expression.arguments.forEach((argument, index) => {
          this.requireAssignable(this.element(argumentTypes, index, expression.loc), this.element(instantiated.parameters, index, expression.loc), argument.loc);
        });
        return instantiated.result;
      }
      case "bundleAccess": {
        const source = this.normalize(this.infer(expression.bundle, context, undefined, false, "bundleAccess"));
        if (source.kind === "thunk" && this.normalize(source.computation).kind === "bundle") {
          this.fail(expression.loc, "bundle access does not force a thunk; use '{force eff}`tag`(...)'");
        }
        if (source.kind !== "bundle") this.fail(expression.loc, "bundle access requires a bundle computation");
        const entry = source.entries.find(({ tag }) => tag === expression.tag);
        if (entry === undefined) this.fail(expression.loc, `bundle has no '${expression.tag}' entry`);
        return entry.type;
      }
      case "bundle": {
        const entries = expression.entries.map((entry) => {
          const type = this.infer(entry.value, context);
          const normalized = this.normalize(type);
          if (normalized.kind !== "function" && normalized.kind !== "forall") this.fail(entry.loc, "bundle entries must be functions");
          return { tag: entry.tag, type, loc: entry.loc };
        });
        return { kind: "bundle", entries, loc: expression.loc };
      }
      case "handler": {
        this.validateType(expression.result, context.types, new Set(context.capabilities.keys()));
        if (this.isComputation(expression.result)) this.fail(expression.result.loc, "handler result must be a value type");
        const requiredEffects = new Map<string, Syntax.EffectReference>();
        for (const implementation of expression.capabilities) {
          const declared = this.capabilities.get(implementation.capability);
          if (declared === undefined) this.fail(implementation.loc, `unknown capability '${implementation.capability}'`);
          if (declared.length !== implementation.entries.length) this.fail(implementation.loc, `capability '${implementation.capability}' implementation is incomplete`);
          for (const entry of implementation.entries) {
            if (entry.value.kind !== "function") this.fail(entry.loc, "handler entries must be function expressions");
            const expectedOperation = declared.find(({ tag }) => tag === entry.tag);
            if (expectedOperation === undefined) this.fail(entry.loc, `capability '${implementation.capability}' has no operation '${entry.tag}'`);
            const type = this.infer(entry.value, {
              ...context,
              aborts: [...context.aborts, expression.result],
              allowFunctionAbort: true,
            });
            const clause = this.normalize(type);
            const operation = this.normalize(expectedOperation.type);
            if (clause.kind !== "function" || operation.kind !== "function" || !this.operationAssignable(clause, operation)) {
              this.fail(entry.loc, `handler clause type mismatch: expected ${this.describe(expectedOperation.type)}, found ${this.describe(type)}`);
            }
            for (const effect of operation.effects) {
              if ("row" in effect && !clause.effects.some((candidate) => "row" in candidate && candidate.row === effect.row)) {
                this.fail(entry.loc, `handler clause must be polymorphic in effect row '..${effect.row}'`);
              }
            }
            for (const effect of clause.effects) {
              if (operation.effects.some((candidate) => this.sameEffect(effect, candidate))) continue;
              if (isCapabilityReference(effect) && effect.name !== undefined) continue;
              const key = "row" in effect ? `..${effect.row}` : `${effect.name ?? ""}:${effect.capability}`;
              requiredEffects.set(key, effect);
            }
          }
        }
        const capabilities = expression.capabilities.map(({ capability }) => capability);
        const captures = [...this.capabilityCaptures(expression, context.capabilities)];
        return { kind: "handler", result: expression.result, effects: [...requiredEffects.values()], capabilities, captures, loc: expression.loc };
      }
      case "function": {
        this.validateTypeParameters(expression.typeParameters);
        const nestedTypes = new Set(context.types);
        for (const parameter of expression.typeParameters) nestedTypes.add(parameter.name);
        this.validateEffects(expression.effects, nestedTypes);
        const nestedCapabilities = new Set(this.capabilityMap(expression.effects).keys());
        for (const parameter of expression.parameters) this.validateType(parameter.type, nestedTypes, nestedCapabilities);
        this.validateType(expression.result, nestedTypes, nestedCapabilities);
        const nestedValues = new Map(context.values);
        for (const parameter of expression.parameters) nestedValues.set(parameter.name, parameter.type);
        const capabilities = context.allowFunctionAbort
          ? new Map([...context.capabilities, ...this.capabilityMap(expression.effects)])
          : this.capabilityMap(expression.effects);
        const nested = {
          ...context,
          values: nestedValues,
          types: nestedTypes,
          joins: new Map<string, JoinInfo>(),
          aborts: context.allowFunctionAbort ? context.aborts : [],
          allowFunctionAbort: false,
          effects: this.effectSet(expression.effects),
          effectRows: this.effectRowSet(expression.effects),
          rowRequirements: new Set<string>(),
          capabilities,
          inferredEffects: undefined,
          handledEffects: undefined,
        };
        const actual = this.infer(expression.body, nested, expression.result, true);
        this.requireAssignable(actual, expression.result, expression.body.loc);
        if (!this.lmir) {
          const usage = this.usage(expression.body, new Set(this.functions.keys()));
          for (const parameter of expression.parameters) this.requireLinear(parameter.name, usage, parameter.loc);
          this.checkConsumptionOrder(expression.body, expression.parameters.map(({ name }) => name), new Set(this.functions.keys()));
        }
        const fn: Syntax.Type = {
          kind: "function",
          effects: this.includeRowRequirements(expression.effects, nested.rowRequirements, expression.loc),
          parameters: expression.parameters.map(({ type }) => type),
          result: expression.result,
          loc: expression.loc,
        };
        return expression.typeParameters.length === 0 ? fn : { kind: "forall", parameters: expression.typeParameters, body: fn, loc: expression.loc };
      }
      case "let": {
        const value = this.infer(expression.value, context);
        const nestedValues = new Map(context.values);
        if (expression.name !== "_") nestedValues.set(expression.name, this.returnedValue(value));
        return this.infer(expression.body, { ...context, values: nestedValues }, expected, tail, position);
      }
      case "match": return this.inferMatch(expression, context, expected, tail);
      case "join": {
        for (const parameter of expression.parameters) this.validateType(parameter.type, context.types, new Set(context.capabilities.keys()));
        const joins = new Map(context.joins);
        const join: JoinInfo = { parameters: expression.parameters, result: expected };
        joins.set(expression.name, join);
        const joinValues = new Map(context.values);
        for (const parameter of expression.parameters) joinValues.set(parameter.name, parameter.type);
        const joinType = this.infer(expression.joinBody, { ...context, values: joinValues, joins }, expected, true);
        if (join.result === undefined) join.result = joinType;
        if (expected !== undefined) this.requireAssignable(joinType, expected, expression.joinBody.loc);
        if (!this.lmir) {
          const joinUsage = this.usage(expression.joinBody, new Set([...this.functions.keys(), expression.name]));
          for (const parameter of expression.parameters) this.requireLinear(parameter.name, joinUsage, parameter.loc);
          for (const parameter of expression.parameters) joinUsage.delete(parameter.name);
          const captured = joinUsage.keys().next().value;
          if (captured !== undefined) this.fail(expression.joinBody.loc, `linear value '${captured}' captured by recursive join; pass it as a join parameter`);
          this.checkConsumptionOrder(expression.joinBody, expression.parameters.map(({ name }) => name), new Set([...this.functions.keys(), expression.name]));
        }
        const result = expected ?? joinType;
        const bodyType = this.infer(expression.body, { ...context, joins }, result, tail, position);
        this.requireAssignable(bodyType, result, expression.body.loc);
        return result;
      }
      case "jump": {
        if (!tail) this.fail(expression.loc, "jump is only allowed in tail position");
        const join = context.joins.get(expression.name);
        if (join === undefined) this.fail(expression.loc, `unknown join point '${expression.name}'`);
        if (join.parameters.length !== expression.arguments.length) this.fail(expression.loc, `join point expects ${join.parameters.length} argument(s)`);
        expression.arguments.forEach((argument, index) => {
          const parameter = this.element(join.parameters, index, expression.loc);
          this.requireAssignable(this.infer(argument, context, parameter.type, false, "argument"), parameter.type, argument.loc);
        });
        return join.result ?? neverType(expression.loc);
      }
      case "with": {
        const handler = this.normalize(this.infer(expression.handler, context));
        if (handler.kind !== "handler") this.fail(expression.handler.loc, "with requires a handler");
        this.requireEffects(handler.effects, context, expression.handler.loc);
        const effects = new Set(context.effects);
        for (const capability of handler.capabilities) effects.add(capability);
        const handledEffects = new Set(context.handledEffects);
        for (const capability of handler.capabilities) handledEffects.add(capability);
        const capabilities = new Map(context.capabilities);
        for (const binding of expression.bindings) {
          if (!handler.capabilities.includes(binding.capability)) this.fail(binding.loc, `handler does not implement capability '${binding.capability}'`);
          if (capabilities.has(binding.name)) this.fail(binding.loc, `duplicate capability variable '${binding.name}'`);
          capabilities.set(binding.name, binding.capability);
        }
        const result: Syntax.Type = { kind: "return", value: handler.result, loc: expression.loc };
        const bodyType = this.infer(expression.body, { ...context, effects, handledEffects, capabilities }, result, tail, position);
        this.requireAssignable(bodyType, result, expression.body.loc);
        return result;
      }
      case "abort": {
        const target = context.aborts.at(-1);
        if (target === undefined) this.fail(expression.loc, "abort is only allowed directly in a handler clause");
        this.requireAssignable(this.infer(expression.value, context, target), target, expression.value.loc);
        return neverType(expression.loc);
      }
    }
  }

  private returnedValue(type: Syntax.Type): Syntax.Type {
    const normalized = this.normalize(type);
    return normalized.kind === "return" ? normalized.value : type;
  }

  private capabilityCaptures(expression: Syntax.Expr, capabilities: Map<string, string>): Set<string> {
    const captures = new Set<string>();
    const visit = (current: Syntax.Expr): void => {
      if (current.kind === "perform") {
        if (capabilities.has(current.capability)) captures.add(current.capability);
        for (const argument of current.arguments) visit(argument);
        return;
      }
      if (current.kind === "name" || current.kind === "tag" || current.kind === "jump") {
        if (current.kind === "jump") for (const argument of current.arguments) visit(argument);
        return;
      }
      if (current.kind === "tuple") { for (const item of current.items) visit(item); return; }
      if (current.kind === "call") {
        visit(current.callee);
        for (const argument of current.arguments) visit(argument);
        for (const argument of current.capabilityArguments) visit(argument.value);
        return;
      }
      if (current.kind === "bundle") { for (const entry of current.entries) visit(entry.value); return; }
      if (current.kind === "handler") { for (const implementation of current.capabilities) for (const entry of implementation.entries) visit(entry.value); return; }
      if (current.kind === "function" || current.kind === "thunk") { visit(current.body); return; }
      if (current.kind === "let") { visit(current.value); visit(current.body); return; }
      if (current.kind === "match") { visit(current.value); for (const matchCase of current.cases) visit(matchCase.body); return; }
      if (current.kind === "join") { visit(current.joinBody); visit(current.body); return; }
      if (current.kind === "with") { visit(current.handler); visit(current.body); return; }
      if (current.kind === "bundleAccess") { visit(current.bundle); return; }
      visit(current.value);
    };
    visit(expression);
    return captures;
  }

  private availableEffects(context: CheckContext, loc: Syntax.Loc): Syntax.EffectReference[] {
    return [
      ...[...context.effects].map((capability) => ({ capability, loc })),
      ...[...context.effectRows].map((row) => ({ row, loc })),
    ];
  }

  private includeRowRequirements(effects: Syntax.EffectReference[], requirements: Set<string>, loc: Syntax.Loc): Syntax.EffectReference[] {
    if (!effects.some((effect) => "row" in effect)) return effects;
    const missing = [...requirements]
      .filter((capability) => !effects.some((effect) => isCapabilityReference(effect) && effect.capability === capability && effect.name === undefined))
      .map((capability) => ({ capability, loc }));
    return effects.flatMap((effect) => "row" in effect ? [...missing, effect] : [effect]);
  }

  private instantiateEffectRows(type: Syntax.Type, available: Syntax.EffectReference[]): Syntax.Type {
    const effects = (items: Syntax.EffectReference[]): Syntax.EffectReference[] => {
      const explicit = items.filter(isCapabilityReference);
      const remainder = available.filter((candidate) => "row" in candidate || !explicit.some((effect) => effect.capability === candidate.capability && effect.name === candidate.name));
      return items.flatMap((effect) => "row" in effect ? remainder : [effect]);
    };
    switch (type.kind) {
      case "tag":
      case "name": return type;
      case "tuple":
      case "union": return { ...type, items: type.items.map((item) => this.instantiateEffectRows(item, available)) };
      case "mu": return { ...type, body: this.instantiateEffectRows(type.body, available) };
      case "thunk": return { ...type, effects: effects(type.effects), computation: this.instantiateEffectRows(type.computation, available) };
      case "return": return { ...type, value: this.instantiateEffectRows(type.value, available) };
      case "function": return {
        ...type,
        effects: effects(type.effects),
        parameters: type.parameters.map((parameter) => this.instantiateEffectRows(parameter, available)),
        result: this.instantiateEffectRows(type.result, available),
      };
      case "forall": return { ...type, body: this.instantiateEffectRows(type.body, available) };
      case "bundle": return { ...type, entries: type.entries.map((entry) => ({ ...entry, type: this.instantiateEffectRows(entry.type, available) })) };
      case "handler": return { ...type, effects: effects(type.effects), result: this.instantiateEffectRows(type.result, available) };
    }
  }

  private requireEffects(required: Syntax.EffectReference[], context: CheckContext, loc: Syntax.Loc): void {
    for (const effect of required) {
      if ("row" in effect) {
        if (!context.effectRows.has(effect.row)) this.fail(loc, `effect row '..${effect.row}' required by call is not available`);
        continue;
      }
      if (effect.name !== undefined) continue;
      if (!context.effects.has(effect.capability)) {
        if (context.effectRows.size === 0) this.fail(loc, `capability '${effect.capability}' required by call is not available`);
        context.rowRequirements.add(effect.capability);
      }
      if (!context.handledEffects?.has(effect.capability)) context.inferredEffects?.set(effect.capability, effect);
    }
  }

  private effectsAssignable(source: Syntax.EffectReference[], target: Syntax.EffectReference[]): boolean {
    return source.every((effect) => target.some((candidate) => this.sameEffect(effect, candidate)));
  }

  private sameEffect(source: Syntax.EffectReference, target: Syntax.EffectReference): boolean {
    if ("row" in source) return "row" in target && source.row === target.row;
    return "capability" in target && source.capability === target.capability && source.name === target.name;
  }

  private operationAssignable(source: Extract<Syntax.Type, { kind: "function" }>, target: Extract<Syntax.Type, { kind: "function" }>): boolean {
    return source.parameters.length === target.parameters.length
      && source.parameters.every((parameter, index) => {
        const other = this.element(target.parameters, index, source.loc);
        return this.assignable(parameter, other) && this.assignable(other, parameter);
      })
      && this.assignable(source.result, target.result);
  }

  private inferMatch(expression: Extract<Syntax.Expr, { kind: "match" }>, context: CheckContext, expected: Syntax.Type | undefined, tail: boolean): Syntax.Type {
    const source = this.normalize(this.infer(expression.value, context));
    const variants = source.kind === "union" ? source.items : [source];
    const covered = new Set<number>();
    let result: Syntax.Type | undefined;
    for (const matchCase of expression.cases) {
      const matches = variants.map((variant, index) => this.patternBindings(matchCase.pattern, this.normalize(variant), index)).filter((item) => item !== undefined);
      if (matches.length === 0) this.fail(matchCase.pattern.loc, "pattern cannot match the scrutinee type");
      const values = new Map(context.values);
      for (const match of matches) {
        covered.add(match.index);
        for (const [name, type] of match.bindings) values.set(name, type);
      }
      const branch = this.infer(matchCase.body, { ...context, values }, expected ?? result, tail);
      if (result === undefined || result.kind === "name" && result.name === "$never") result = branch;
      else if (!(branch.kind === "name" && branch.name === "$never")) this.requireAssignable(branch, result, matchCase.body.loc);
      if (!this.lmir) {
        const usage = this.usage(matchCase.body, new Set(this.functions.keys()));
        const firstMatch = matches[0];
        if (firstMatch === undefined) this.fail(matchCase.pattern.loc, "pattern cannot match the scrutinee type");
        for (const name of firstMatch.bindings.keys()) this.requireLinear(name, usage, matchCase.pattern.loc);
      }
    }
    if (covered.size !== variants.length) this.fail(expression.loc, `non-exhaustive match: covered ${covered.size} of ${variants.length} variant(s)`);
    if (result === undefined) this.fail(expression.loc, "match must have at least one case");
    return result;
  }

  private patternBindings(pattern: Syntax.Pattern, type: Syntax.Type, index: number): { index: number; bindings: Map<string, Syntax.Type> } | undefined {
    const bindings = new Map<string, Syntax.Type>();
    const visit = (current: Syntax.Pattern, target: Syntax.Type): boolean => {
      target = this.normalize(target);
      if (current.kind === "capturePattern") {
        if (bindings.has(current.name)) this.fail(current.loc, `duplicate pattern name '${current.name}'`);
        bindings.set(current.name, target);
        return true;
      }
      if (current.kind === "tagPattern") return target.kind === "tag" && target.value === current.value;
      if (target.kind !== "tuple" || target.items.length !== current.items.length) return false;
      return current.items.every((item, itemIndex) => visit(item, this.element(target.items, itemIndex, current.loc)));
    };
    return visit(pattern, type) ? { index, bindings } : undefined;
  }

  private assignable(sourceType: Syntax.Type, targetType: Syntax.Type): boolean {
    const source = this.normalize(sourceType);
    const target = this.normalize(targetType);
    if (source.kind === "name" && source.name === "$never") return true;
    if (source.kind === "union") return source.items.every((item) => this.assignable(item, target));
    if (target.kind === "union") return target.items.some((item) => this.assignable(source, item));
    if (source.kind === "tag" && target.kind === "name" && target.name === "Int") return /^\d+$/u.test(source.value);
    // STAND-IN: String semantics undecided (may become &str-like).
    if (source.kind === "tag" && target.kind === "name" && target.name === "String") return true;
    if (source.kind !== target.kind) return false;
    switch (source.kind) {
      case "tag": return source.value === (target as typeof source).value;
      case "name": {
        const other = target as typeof source;
        return source.name === other.name && source.args.length === other.args.length
          && source.args.every((argument, index) => {
            const otherArgument = this.element(other.args, index, source.loc);
            return this.assignable(argument, otherArgument) && this.assignable(otherArgument, argument);
          });
      }
      case "tuple": {
        const other = target as typeof source;
        return source.items.length === other.items.length
          && source.items.every((item, index) => this.assignable(item, this.element(other.items, index, source.loc)));
      }
      case "mu": return this.typeKey(source) === this.typeKey(target);
      case "thunk": {
        const other = target as typeof source;
        return this.effectsAssignable(source.effects, other.effects)
          && this.assignable(source.computation, other.computation)
          && source.captures.length === other.captures.length
          && source.captures.every((capture) => other.captures.includes(capture));
      }
      case "return": return this.assignable(source.value, (target as typeof source).value);
      case "function": {
        const other = target as typeof source;
        return source.parameters.length === other.parameters.length
          && this.effectsAssignable(source.effects, other.effects)
          && source.parameters.every((parameter, index) => {
            const otherParameter = this.element(other.parameters, index, source.loc);
            return this.assignable(parameter, otherParameter) && this.assignable(otherParameter, parameter);
          })
          && this.assignable(source.result, other.result);
      }
      case "forall": return this.typeKey(source) === this.typeKey(target);
      case "bundle": {
        const other = target as typeof source;
        return other.entries.every((entry) => {
          const found = source.entries.find(({ tag }) => tag === entry.tag);
          return found !== undefined && this.assignable(found.type, entry.type);
        });
      }
      case "handler": {
        const other = target as typeof source;
        return this.assignable(source.result, other.result)
          && this.assignable(other.result, source.result)
          && this.effectsAssignable(source.effects, other.effects)
          && source.capabilities.length === other.capabilities.length
          && source.capabilities.every((capability) => other.capabilities.includes(capability))
          && source.captures.length === other.captures.length
          && source.captures.every((capture) => other.captures.includes(capture));
      }
    }
  }

  private typeKey(type: Syntax.Type): string {
    let next = 0;
    const visit = (current: Syntax.Type, bound: Map<string, number>): string => {
      current = this.normalize(current);
      if (current.kind === "tag") return `tag:${current.value}`;
      if (current.kind === "name") return `name:${bound.get(current.name) ?? current.name}[${current.args.map((item) => visit(item, bound)).join(",")}]`;
      if (current.kind === "tuple" || current.kind === "union") return `${current.kind}(${current.items.map((item) => visit(item, bound)).join(",")})`;
      if (current.kind === "thunk") return `thunk${this.effectKey(current.effects)}(${visit(current.computation, bound)})at{${current.captures.join(",")}}`;
      if (current.kind === "return") return `return(${visit(current.value, bound)})`;
      if (current.kind === "function") return `fn${this.effectKey(current.effects)}(${current.parameters.map((item) => visit(item, bound)).join(",")})->${visit(current.result, bound)}`;
      if (current.kind === "bundle") return `bundle(${current.entries.map(({ tag, type: entryType }) => `${tag}:${visit(entryType, bound)}`).join(",")})`;
      if (current.kind === "handler") return `handler[${visit(current.result, bound)}]${this.effectKey(current.effects)}for${current.capabilities.join(",")}at{${current.captures.join(",")}}`;
      const nested = new Map(bound);
      if (current.kind === "mu") {
        nested.set(current.name, next++);
        return `mu.${visit(current.body, nested)}`;
      }
      for (const parameter of current.parameters) nested.set(parameter.name, next++);
      return `forall${current.parameters.length}.${visit(current.body, nested)}`;
    };
    return visit(type, new Map());
  }

  private requireAssignable(source: Syntax.Type, target: Syntax.Type, loc: Syntax.Loc): void {
    if (!this.assignable(source, target)) this.fail(loc, `type mismatch: expected ${this.describe(target)}, found ${this.describe(source)}`);
  }

  private describe(type: Syntax.Type): string {
    const normalized = this.normalize(type);
    switch (normalized.kind) {
      case "tag": return `\`${normalized.value}\``;
      case "name": return normalized.name + (normalized.args.length === 0 ? "" : `[${normalized.args.map((item) => this.describe(item)).join(", ")}]`);
      case "tuple": return `(${normalized.items.map((item) => this.describe(item)).join(", ")})`;
      case "union": return normalized.items.map((item) => this.describe(item)).join(" | ");
      case "mu": return `mu ${normalized.name}. ${this.describe(normalized.body)}`;
      case "thunk": return `thunk ${this.describeEffects(normalized.effects)}${this.describe(normalized.computation)}${normalized.captures.length === 0 ? "" : ` at {${normalized.captures.join(", ")}}`}`;
      case "return": return `return ${this.describe(normalized.value)}`;
      case "function": return `${this.describeEffects(normalized.effects)}(${normalized.parameters.map((item) => this.describe(item)).join(", ")}) -> ${this.describe(normalized.result)}`;
      case "forall": return `forall ${normalized.parameters.map(({ name }) => name).join(", ")}. ${this.describe(normalized.body)}`;
      case "bundle": return `bundle { ${normalized.entries.map(({ tag, type }) => `\`${tag}\`: ${this.describe(type)}`).join(", ")} }`;
      case "handler": return `handler[${this.describe(normalized.result)}] ${this.describeEffects(normalized.effects)}for ${normalized.capabilities.join(", ")}${normalized.captures.length === 0 ? "" : ` at {${normalized.captures.join(", ")}}`}`;
    }
  }

  private describeEffects(effects: Syntax.EffectReference[]): string {
    return effects.length === 0 ? "" : `{${effects.map((effect) => "row" in effect ? `..${effect.row}` : effect.name === undefined ? effect.capability : `${effect.name}: ${effect.capability}`).join(", ")}} `;
  }

  private effectKey(effects: Syntax.EffectReference[]): string {
    return `{${effects.map((effect) => "row" in effect ? `..${effect.row}` : `${effect.name ?? ""}:${effect.capability}`).join(",")}}`;
  }

  private usage(expression: Syntax.Expr, globals: Set<string>): Map<string, number> {
    const merge = (...maps: Map<string, number>[]): Map<string, number> => {
      const result = new Map<string, number>();
      for (const map of maps) for (const [name, count] of map) result.set(name, (result.get(name) ?? 0) + count);
      return result;
    };
    switch (expression.kind) {
      case "name": return globals.has(expression.name) ? new Map() : new Map([[expression.name, 1]]);
      case "tag": return new Map();
      case "tuple": return merge(...expression.items.map((item) => this.usage(item, globals)));
      case "thunk":
      case "roll":
      case "unroll":
      case "force":
      case "return":
      case "drop":
        return this.usage(expression.kind === "thunk" ? expression.body : expression.value, globals);
      case "dup": {
        if (expression.value.kind !== "name") this.fail(expression.loc, "dup requires a linear variable name");
        return new Map();
      }
      case "assert": return this.usage(expression.value, globals);
      case "call": return merge(this.usage(expression.callee, globals), ...expression.arguments.map((argument) => this.usage(argument, globals)));
      case "perform": return merge(...expression.arguments.map((argument) => this.usage(argument, globals)));
      case "bundleAccess": return this.usage(expression.bundle, globals);
      case "bundle": return merge(...expression.entries.map((entry) => this.usage(entry.value, globals)));
      case "handler": return merge(...expression.capabilities.flatMap((implementation) => implementation.entries.map((entry) => this.usage(entry.value, globals))));
      case "function": {
        const usages = this.usage(expression.body, globals);
        for (const parameter of expression.parameters) usages.delete(parameter.name);
        return usages;
      }
      case "let": {
        const body = this.usage(expression.body, globals);
        if (!this.lmir && expression.name !== "_") this.requireLinear(expression.name, body, expression.loc);
        body.delete(expression.name);
        return merge(this.usage(expression.value, globals), body);
      }
      case "match": {
        const branches = expression.cases.map((matchCase) => {
          const usage = this.usage(matchCase.body, globals);
          for (const name of this.patternNames(matchCase.pattern)) usage.delete(name);
          return usage;
        });
        const first = branches[0] ?? new Map();
        for (const branch of branches.slice(1)) {
          const names = new Set([...first.keys(), ...branch.keys()]);
          for (const name of names) if (!this.lmir && (first.get(name) ?? 0) !== (branch.get(name) ?? 0)) {
            this.fail(expression.loc, `linear value '${name}' is never consumed`);
          }
        }
        return merge(this.usage(expression.value, globals), first);
      }
      case "join": {
        const joinBody = this.usage(expression.joinBody, new Set([...globals, expression.name]));
        for (const parameter of expression.parameters) joinBody.delete(parameter.name);
        return merge(joinBody, this.usage(expression.body, new Set([...globals, expression.name])));
      }
      case "jump": return merge(...expression.arguments.map((argument) => this.usage(argument, globals)));
      case "with": {
        return merge(this.usage(expression.handler, globals), this.usage(expression.body, globals));
      }
      case "abort": return this.usage(expression.value, globals);
    }
  }

  private checkConsumptionOrder(expression: Syntax.Expr, names: string[], globals: Set<string>): void {
    const state = new Map(names.map((name) => [name, 1]));
    const requireConsumed = (name: string, loc: Syntax.Loc, current: Map<string, number>): void => {
      if ((current.get(name) ?? 0) > 0) this.fail(loc, `linear value '${name}' is never consumed`);
    };
    const consume = (name: string, loc: Syntax.Loc, current: Map<string, number>): void => {
      if (globals.has(name) || !current.has(name)) return;
      const available = current.get(name) ?? 0;
      if (available < 1) this.fail(loc, `linear value '${name}' used after it was consumed`);
      current.set(name, available - 1);
    };
    const visit = (currentExpression: Syntax.Expr, current: Map<string, number>): void => {
      switch (currentExpression.kind) {
        case "name": consume(currentExpression.name, currentExpression.loc, current); return;
        case "tag": return;
        case "tuple": for (const item of currentExpression.items) visit(item, current); return;
        case "thunk":
        case "function": {
          const parameters = currentExpression.kind === "function" ? currentExpression.parameters.map(({ name }) => name) : [];
          const captures = this.usage(currentExpression.body, globals);
          for (const parameter of parameters) captures.delete(parameter);
          for (const name of captures.keys()) consume(name, currentExpression.loc, current);
          this.checkConsumptionOrder(currentExpression.body, [...parameters, ...captures.keys()], globals);
          return;
        }
        case "roll":
        case "unroll":
        case "return":
        case "drop": visit(currentExpression.value, current); return;
        case "force": visit(currentExpression.value, current); return;
        case "dup": {
          if (currentExpression.value.kind !== "name") this.fail(currentExpression.loc, "dup requires a linear variable name");
          const name = currentExpression.value.name;
          if (globals.has(name) || !current.has(name)) return;
          const available = current.get(name) ?? 0;
          if (available < 1) this.fail(currentExpression.loc, `linear value '${name}' duplicated after it was consumed`);
          return;
        }
        case "assert": visit(currentExpression.value, current); return;
        case "call": visit(currentExpression.callee, current); for (const argument of currentExpression.arguments) visit(argument, current); return;
        case "perform": for (const argument of currentExpression.arguments) visit(argument, current); return;
        case "bundleAccess": visit(currentExpression.bundle, current); return;
        case "bundle": for (const entry of currentExpression.entries) visit(entry.value, current); return;
        case "handler": for (const implementation of currentExpression.capabilities) for (const entry of implementation.entries) visit(entry.value, current); return;
        case "let": {
          visit(currentExpression.value, current);
          if (currentExpression.name === "_") {
            visit(currentExpression.body, current);
            return;
          }
          const previous = current.get(currentExpression.name);
          current.set(currentExpression.name, 1);
          visit(currentExpression.body, current);
          requireConsumed(currentExpression.name, currentExpression.loc, current);
          if (previous === undefined) current.delete(currentExpression.name);
          else current.set(currentExpression.name, previous);
          return;
        }
        case "match": {
          visit(currentExpression.value, current);
          let result: Map<string, number> | undefined;
          for (const matchCase of currentExpression.cases) {
            const branch = new Map(current);
            const patternNames = this.patternNames(matchCase.pattern);
            const previous = new Map(patternNames.map((name) => [name, branch.get(name)]));
            for (const name of patternNames) branch.set(name, 1);
            visit(matchCase.body, branch);
            for (const name of patternNames) {
              requireConsumed(name, matchCase.loc, branch);
              const available = previous.get(name);
              if (available === undefined) branch.delete(name);
              else branch.set(name, available);
            }
            if (result === undefined) result = branch;
            else {
              const branchNames = new Set([...result.keys(), ...branch.keys()]);
              for (const name of branchNames) if ((branch.get(name) ?? 0) !== (result.get(name) ?? 0)) {
                this.fail(matchCase.loc, `linear value '${name}' is never consumed`);
              }
            }
          }
          if (result !== undefined) {
            current.clear();
            for (const [name, count] of result) current.set(name, count);
          }
          return;
        }
        case "join": visit(currentExpression.body, current); return;
        case "jump": for (const argument of currentExpression.arguments) visit(argument, current); return;
        case "with": {
          visit(currentExpression.handler, current);
          visit(currentExpression.body, current);
          return;
        }
        case "abort": {
          visit(currentExpression.value, current);
          for (const [name, count] of current) if (count > 0) this.fail(currentExpression.loc, `linear value '${name}' is never consumed before abort`);
          return;
        }
      }
    };
    visit(expression, state);
    for (const name of names) requireConsumed(name, expression.loc, state);
  }

  private patternNames(pattern: Syntax.Pattern): string[] {
    if (pattern.kind === "capturePattern") return [pattern.name];
    if (pattern.kind === "tagPattern") return [];
    return pattern.items.flatMap((item) => this.patternNames(item));
  }

  private validateSsaNames(declaration: Syntax.FunctionDeclaration, globals: Set<string>): void {
    const bind = (name: string, loc: Syntax.Loc, scope: Set<string>): void => {
      if (name === "_") return;
      if (scope.has(name)) this.fail(loc, `name '${name}' is already bound; LTIR names are SSA`);
      scope.add(name);
    };
    const bindPattern = (pattern: Syntax.Pattern, scope: Set<string>): void => {
      if (pattern.kind === "capturePattern") {
        bind(pattern.name, pattern.loc, scope);
      } else if (pattern.kind === "tuplePattern") {
        for (const item of pattern.items) bindPattern(item, scope);
      }
    };
    const visit = (expression: Syntax.Expr, scope: Set<string>, dupAllowed = false): void => {
      switch (expression.kind) {
        case "name": case "tag": return;
        case "thunk": visit(expression.body, new Set(scope)); return;
        case "roll": case "unroll": case "force": case "return": case "drop": case "assert": case "abort":
          visit(expression.value, scope); return;
        case "dup": {
          if (!dupAllowed) this.fail(expression.loc, "dup must bind its copy to a fresh name");
          visit(expression.value, scope);
          return;
        }
        case "tuple": for (const item of expression.items) visit(item, scope); return;
        case "call": {
          visit(expression.callee, scope);
          for (const argument of expression.capabilityArguments) visit(argument.value, scope);
          for (const argument of expression.arguments) visit(argument, scope);
          return;
        }
        case "perform": case "jump": for (const argument of expression.arguments) visit(argument, scope); return;
        case "bundleAccess": visit(expression.bundle, scope); return;
        case "bundle": for (const entry of expression.entries) visit(entry.value, new Set(scope)); return;
        case "handler": for (const capability of expression.capabilities) for (const entry of capability.entries) visit(entry.value, new Set(scope)); return;
        case "function": {
          const nested = new Set(scope);
          for (const parameter of expression.parameters) bind(parameter.name, parameter.loc, nested);
          visit(expression.body, nested);
          return;
        }
        case "let": {
          visit(expression.value, scope, expression.name !== "_");
          const nested = new Set(scope);
          bind(expression.name, expression.loc, nested);
          visit(expression.body, nested);
          return;
        }
        case "match": {
          visit(expression.value, scope);
          for (const matchCase of expression.cases) {
            const nested = new Set(scope);
            bindPattern(matchCase.pattern, nested);
            visit(matchCase.body, nested);
          }
          return;
        }
        case "join": {
          const joinScope = new Set(scope);
          for (const parameter of expression.parameters) bind(parameter.name, parameter.loc, joinScope);
          visit(expression.joinBody, joinScope);
          visit(expression.body, new Set(scope));
          return;
        }
        case "with": visit(expression.handler, scope); visit(expression.body, scope); return;
      }
    };
    const scope = new Set(globals);
    for (const parameter of declaration.parameters) bind(parameter.name, parameter.loc, scope);
    visit(declaration.body, scope);
  }

  private requireLinear(name: string, usage: Map<string, number>, loc: Syntax.Loc): void {
    const count = usage.get(name) ?? 0;
    if (count > 1) this.fail(loc, `linear value '${name}' must be consumed exactly once, found ${count} uses`);
  }

  private element<T>(items: T[], index: number, loc: Syntax.Loc): T {
    const item = items[index];
    if (item === undefined) this.fail(loc, "internal error: missing checked list element");
    return item;
  }

  private fail(loc: Syntax.Loc, message: string): never {
    throw new LtirTypeError(loc, message);
  }
}

export const check = (program: Syntax.Program): void => new Checker().check(program);
export const checkLmir = (program: Syntax.Program): void => new Checker(true).check(program);
