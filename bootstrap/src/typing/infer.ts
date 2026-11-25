import type { CapabilityReference, EffectReference, Expr, Pattern, Type } from "#src/syntax.ts";
import { capabilityMap, effectRowSet, effectSet, sameEffect, validateEffects } from "#src/effects/reference.ts";
import { freeNames } from "#src/scope/traverse.ts";
import { checkConsumptionOrder } from "#src/linearity/consumption.ts";
import { requireLinear, usage } from "#src/linearity/usage.ts";
import { element, fail } from "#src/diagnostic.ts";
import { assignable, operationAssignable, requireAssignable } from "#src/types/equivalence.ts";
import { describe } from "#src/types/describe.ts";
import { instantiate, isComputation, normalize, returnedValue } from "#src/types/normalize.ts";
import type { CheckContext, Environment, JoinInfo, ValuePosition } from "#src/typing/context.ts";
import { neverType } from "#src/typing/context.ts";
import { availableEffects, includeRowRequirements, instantiateEffectRows, requireEffects } from "#src/effects/row.ts";
import { validateType, validateTypeParameters } from "#src/types/validate.ts";
import { substitute } from "#src/types/substitute.ts";

const patternBindings = (environment: Environment, pattern: Pattern, type: Type, index: number): { index: number; bindings: Map<string, Type> } | undefined => {
  const bindings = new Map<string, Type>();
  const visit = (current: Pattern, target: Type): boolean => {
    target = normalize(environment.aliases, target);
    if (current.kind === "capturePattern") {
      if (bindings.has(current.name)) {fail(current.loc, `duplicate pattern name '${current.name}'`);}
      bindings.set(current.name, target);
      return true;
    }
    if (current.kind === "tagPattern") {return target.kind === "tag" && target.value === current.value;}
    if (target.kind !== "tuple" || target.items.length !== current.items.length) {return false;}
    return current.items.every((item, itemIndex) => visit(item, element(target.items, itemIndex, current.loc)));
  };
  return visit(pattern, type) ? { index, bindings } : undefined;
};

const inferMatch = (environment: Environment, expression: Extract<Expr, { kind: "match" }>, context: CheckContext, expected: Type | undefined, tail: boolean): Type => {
  const source = normalize(environment.aliases, infer(environment, expression.value, context));
  const variants = source.kind === "union" ? source.items : [source];
  const covered = new Set<number>();
  let result: Type | undefined;
  for (const matchCase of expression.cases) {
    const matches = variants.map((variant, index) => patternBindings(environment, matchCase.pattern, normalize(environment.aliases, variant), index)).filter((item) => item !== undefined);
    if (matches.length === 0) {fail(matchCase.pattern.loc, "pattern cannot match the scrutinee type");}
    const values = new Map(context.values);
    for (const match of matches) {
      covered.add(match.index);
      for (const [name, type] of match.bindings) {values.set(name, type);}
    }
    const branch = infer(environment, matchCase.body, { ...context, values }, expected ?? result, tail);
    if (result === undefined || result.kind === "name" && result.name === "$never") {result = branch;}
    else if (!(branch.kind === "name" && branch.name === "$never")) {requireAssignable(environment.aliases, branch, result, matchCase.body.loc);}
    if (!environment.lmir) {
      const bodyUsage = usage(matchCase.body, new Set(environment.functions.keys()));
      const firstMatch = matches[0];
      if (firstMatch === undefined) {fail(matchCase.pattern.loc, "pattern cannot match the scrutinee type");}
      for (const name of firstMatch.bindings.keys()) {requireLinear(name, bodyUsage, matchCase.pattern.loc);}
    }
  }
  if (covered.size !== variants.length) {fail(expression.loc, `non-exhaustive match: covered ${covered.size} of ${variants.length} variant(s)`);}
  if (result === undefined) {fail(expression.loc, "match must have at least one case");}
  return result;
};

export const infer = (environment: Environment, expression: Expr, context: CheckContext, expected?: Type, tail = false, position: ValuePosition = "general"): Type => {
  switch (expression.kind) {
    case "name": {
      const type = context.values.get(expression.name);
      if (type === undefined) {fail(expression.loc, `unknown value '${expression.name}'`);}
      return type;
    }
    case "tag": {
      const exact: Type = { kind: "tag", value: expression.value, loc: expression.loc };
      if (expected !== undefined && assignable(environment.aliases, exact, expected)) {return expected;}
      return exact;
    }
    case "tuple": {
      const expectedTuple = expected === undefined ? undefined : normalize(environment.aliases, expected);
      const targetItems = expectedTuple?.kind === "tuple" ? expectedTuple.items : [];
      const tuple: Type = {
        kind: "tuple",
        items: expression.items.map((item, index) => infer(environment, item, context, targetItems[index])),
        loc: expression.loc,
      };
      return tuple;
    }
    case "thunk": {
      const target = expected === undefined ? undefined : normalize(environment.aliases, expected);
      const expectedThunk = target?.kind === "thunk" ? target : undefined;
      let effects = expectedThunk?.effects;
      if (effects === undefined) {
        const inferredEffects = new Map<string, CapabilityReference>();
        infer(environment, expression.body, {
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
      const computation = infer(environment, expression.body, {
        ...context,
        joins: new Map(),
        aborts: [],
        allowFunctionAbort: false,
        effects: effectSet(effects),
        effectRows: effectRowSet(effects),
        rowRequirements,
        inferredEffects: undefined,
        handledEffects: undefined,
      }, undefined, true);
      effects = includeRowRequirements(effects, rowRequirements, expression.loc);
      const captures = freeNames(expression.body).capabilities.filter((name) => context.capabilities.has(name));
      return { kind: "thunk", effects, computation, captures, loc: expression.loc };
    }
    case "force": {
      const type = normalize(environment.aliases, infer(environment, expression.value, context, undefined, false, "callee"));
      if (type.kind !== "thunk") {fail(expression.loc, "force requires a thunk");}
      requireEffects(type.effects, context, expression.loc);
      expression.mayAbort = type.effects.length > 0;
      return type.computation;
    }
    case "return": {
      const target = expected === undefined ? undefined : normalize(environment.aliases, expected);
      const valueType = infer(environment, expression.value, context, target?.kind === "return" ? target.value : undefined);
      return { kind: "return", value: valueType, loc: expression.loc };
    }
    case "roll": {
      if (expected === undefined) {fail(expression.loc, "roll requires a target type assertion");}
      const target = normalize(environment.aliases, expected);
      if (target.kind !== "mu") {fail(expression.loc, "roll target must be an iso-recursive mu type");}
      const unfolded = substitute(target.body, new Map([[target.name, target]]));
      requireAssignable(environment.aliases, infer(environment, expression.value, context, unfolded), unfolded, expression.value.loc);
      return expected;
    }
    case "unroll": {
      const source = normalize(environment.aliases, infer(environment, expression.value, context));
      if (source.kind !== "mu") {fail(expression.loc, "unroll requires an iso-recursive mu value");}
      return substitute(source.body, new Map([[source.name, source]]));
    }
    case "dup": {
      if (environment.lmir) {fail(expression.loc, `${expression.kind} is not part of LMIR`);}
      if (expression.value.kind !== "name") {fail(expression.loc, "dup requires a linear variable name");}
      const value = infer(environment, expression.value, context, undefined, false, "linear");
      return { kind: "return", value, loc: expression.loc };
    }
    case "drop": {
      if (environment.lmir) {fail(expression.loc, `${expression.kind} is not part of LMIR`);}
      infer(environment, expression.value, context, undefined, false, "linear");
      return { kind: "return", value: { kind: "tuple", items: [], loc: expression.loc }, loc: expression.loc };
    }
    case "assert": {
      validateType(environment.aliases, environment.capabilities, expression.type, context.types, new Set(context.capabilities.keys()));
      const actual = infer(environment, expression.value, context, expression.type, tail, position);
      requireAssignable(environment.aliases, actual, expression.type, expression.loc);
      return expression.type;
    }
    case "call": {
      let callee = infer(environment, expression.callee, context, undefined, false, "callee");
      callee = instantiate(environment.aliases, callee, expression.typeArguments, expression.loc);
      callee = normalize(environment.aliases, callee);
      if (callee.kind !== "function") {fail(expression.loc, "only a function can be applied");}
      const originalCallee = callee;
      if (originalCallee.parameters.length !== expression.arguments.length) {
        fail(expression.loc, `function expects ${originalCallee.parameters.length} argument(s), found ${expression.arguments.length}`);
      }
      const argumentTypes = expression.arguments.map((argument, index) => {
        const parameter = element(originalCallee.parameters, index, expression.loc);
        const argumentType = infer(environment, argument, context, parameter, false, "argument");
        if (normalize(environment.aliases, argumentType).kind === "handler") {fail(argument.loc, "handlers can only be installed by with");}
        return argumentType;
      });
      callee = normalize(environment.aliases, instantiateEffectRows(originalCallee, availableEffects(context, expression.loc)));
      if (callee.kind !== "function") {throw new Error("internal error: effect-row substitution changed a function type");}
      requireEffects(callee.effects, context, expression.loc);
      expression.mayAbort = callee.effects.length > 0;
      const named = callee.effects.filter((effect): effect is CapabilityReference & { name: string } => effect.kind === "capability" && effect.name !== undefined);
      if (named.length !== expression.capabilityArguments.length) {
        fail(expression.loc, `function expects ${named.length} named capability argument(s), found ${expression.capabilityArguments.length}`);
      }
      for (const parameter of named) {
        const argument = expression.capabilityArguments.find(({ name }) => name === parameter.name);
        if (argument === undefined) {fail(expression.loc, `missing named capability argument '${parameter.name}'`);}
        if (argument.value.kind !== "name") {fail(argument.loc, "a named capability argument must be a capability variable");}
        const capability = context.capabilities.get(argument.value.name);
        if (capability === undefined) {fail(argument.loc, `unknown capability variable '${argument.value.name}'`);}
        if (capability !== parameter.capability) {fail(argument.loc, `capability '${argument.value.name}' has type ${capability}, expected ${parameter.capability}`);}
      }
      expression.arguments.forEach((argument, index) => {
        const parameter = element(callee.parameters, index, expression.loc);
        requireAssignable(environment.aliases, element(argumentTypes, index, expression.loc), parameter, argument.loc);
      });
      return callee.result;
    }
    case "perform": {
      const namedCapability = context.capabilities.get(expression.capability);
      const capability = namedCapability ?? expression.capability;
      const entries = environment.capabilities.get(capability);
      if (entries === undefined) {fail(expression.loc, `unknown capability '${capability}'`);}
      if (namedCapability === undefined && !context.effects.has(capability)) {
        if (context.effectRows.size === 0) {fail(expression.loc, `capability '${capability}' is not available`);}
        context.rowRequirements.add(capability);
      }
      if (namedCapability === undefined && !context.handledEffects?.has(capability)) {
        context.inferredEffects?.set(capability, { kind: "capability", capability, loc: expression.loc });
      }
      const effect = entries.find(({ tag }) => tag === expression.tag)?.type;
      if (effect === undefined) {fail(expression.loc, `capability '${capability}' has no operation '${expression.tag}'`);}
      const operation = normalize(environment.aliases, instantiate(environment.aliases, effect, [], expression.loc));
      if (operation.kind !== "function") {fail(expression.loc, "a polymorphic effect requires explicit type arguments");}
      if (operation.parameters.length !== expression.arguments.length) {
        fail(expression.loc, `operation '${capability}\`${expression.tag}' expects ${operation.parameters.length} argument(s), found ${expression.arguments.length}`);
      }
      const argumentTypes = expression.arguments.map((argument, index) => {
        const parameter = element(operation.parameters, index, expression.loc);
        return infer(environment, argument, context, parameter, false, "argument");
      });
      const instantiated = normalize(environment.aliases, instantiateEffectRows(operation, availableEffects(context, expression.loc)));
      if (instantiated.kind !== "function") {throw new Error("internal error: effect-row substitution changed an operation type");}
      requireEffects(instantiated.effects, context, expression.loc);
      expression.operationEffects = instantiated.effects;
      expression.mayAbort = true;
      expression.arguments.forEach((argument, index) => {
        requireAssignable(environment.aliases, element(argumentTypes, index, expression.loc), element(instantiated.parameters, index, expression.loc), argument.loc);
      });
      return instantiated.result;
    }
    case "bundleAccess": {
      const source = normalize(environment.aliases, infer(environment, expression.bundle, context, undefined, false, "bundleAccess"));
      if (source.kind === "thunk" && normalize(environment.aliases, source.computation).kind === "bundle") {
        fail(expression.loc, "bundle access does not force a thunk; use '{force eff}`tag`(...)'");
      }
      if (source.kind !== "bundle") {fail(expression.loc, "bundle access requires a bundle computation");}
      const entry = source.entries.find(({ tag }) => tag === expression.tag);
      if (entry === undefined) {fail(expression.loc, `bundle has no '${expression.tag}' entry`);}
      return entry.type;
    }
    case "bundle": {
      const entries = expression.entries.map((entry) => {
        const type = infer(environment, entry.value, context);
        const normalized = normalize(environment.aliases, type);
        if (normalized.kind !== "function" && normalized.kind !== "forall") {fail(entry.loc, "bundle entries must be functions");}
        return { tag: entry.tag, type, loc: entry.loc };
      });
      return { kind: "bundle", entries, loc: expression.loc };
    }
    case "handler": {
      validateType(environment.aliases, environment.capabilities, expression.result, context.types, new Set(context.capabilities.keys()));
      if (isComputation(environment.aliases, expression.result)) {fail(expression.result.loc, "handler result must be a value type");}
      const requiredEffects = new Map<string, EffectReference>();
      for (const implementation of expression.capabilities) {
        const declared = environment.capabilities.get(implementation.capability);
        if (declared === undefined) {fail(implementation.loc, `unknown capability '${implementation.capability}'`);}
        if (declared.length !== implementation.entries.length) {fail(implementation.loc, `capability '${implementation.capability}' implementation is incomplete`);}
        for (const entry of implementation.entries) {
          if (entry.value.kind !== "function") {fail(entry.loc, "handler entries must be function expressions");}
          const expectedOperation = declared.find(({ tag }) => tag === entry.tag);
          if (expectedOperation === undefined) {fail(entry.loc, `capability '${implementation.capability}' has no operation '${entry.tag}'`);}
          const type = infer(environment, entry.value, {
            ...context,
            aborts: [...context.aborts, expression.result],
            allowFunctionAbort: true,
          });
          const clause = normalize(environment.aliases, type);
          const operation = normalize(environment.aliases, expectedOperation.type);
          if (clause.kind !== "function" || operation.kind !== "function" || !operationAssignable(environment.aliases, clause, operation)) {
            fail(entry.loc, `handler clause type mismatch: expected ${describe(environment.aliases, expectedOperation.type)}, found ${describe(environment.aliases, type)}`);
          }
          for (const effect of operation.effects) {
            if (effect.kind === "row" && !clause.effects.some((candidate) => candidate.kind === "row" && candidate.row === effect.row)) {
              fail(entry.loc, `handler clause must be polymorphic in effect row '..${effect.row}'`);
            }
          }
          for (const effect of clause.effects) {
            if (operation.effects.some((candidate) => sameEffect(effect, candidate))) {continue;}
            if (effect.kind === "capability" && effect.name !== undefined) {continue;}
            const key = effect.kind === "row" ? `..${effect.row}` : `${effect.name ?? ""}:${effect.capability}`;
            requiredEffects.set(key, effect);
          }
        }
      }
      const capabilities = expression.capabilities.map(({ capability }) => capability);
      const captures = freeNames(expression).capabilities.filter((name) => context.capabilities.has(name));
      return { kind: "handler", result: expression.result, effects: [...requiredEffects.values()], capabilities, captures, loc: expression.loc };
    }
    case "function": {
      validateTypeParameters(expression.typeParameters);
      const nestedTypes = new Set(context.types);
      for (const parameter of expression.typeParameters) {nestedTypes.add(parameter.name);}
      validateEffects(environment.capabilities, expression.effects);
      const nestedCapabilities = new Set(capabilityMap(expression.effects).keys());
      for (const parameter of expression.parameters) {validateType(environment.aliases, environment.capabilities, parameter.type, nestedTypes, nestedCapabilities);}
      validateType(environment.aliases, environment.capabilities, expression.result, nestedTypes, nestedCapabilities);
      const nestedValues = new Map(context.values);
      for (const parameter of expression.parameters) {nestedValues.set(parameter.name, parameter.type);}
      const capabilities = context.allowFunctionAbort
        ? new Map([...context.capabilities, ...capabilityMap(expression.effects)])
        : capabilityMap(expression.effects);
      const nested = {
        ...context,
        values: nestedValues,
        types: nestedTypes,
        joins: new Map<string, JoinInfo>(),
        aborts: context.allowFunctionAbort ? context.aborts : [],
        allowFunctionAbort: false,
        effects: effectSet(expression.effects),
        effectRows: effectRowSet(expression.effects),
        rowRequirements: new Set<string>(),
        capabilities,
        inferredEffects: undefined,
        handledEffects: undefined,
      };
      const actual = infer(environment, expression.body, nested, expression.result, true);
      requireAssignable(environment.aliases, actual, expression.result, expression.body.loc);
      if (!environment.lmir) {
        const bodyUsage = usage(expression.body, new Set(environment.functions.keys()));
        for (const parameter of expression.parameters) {requireLinear(parameter.name, bodyUsage, parameter.loc);}
        checkConsumptionOrder(expression.body, expression.parameters.map(({ name }) => name), new Set(environment.functions.keys()));
      }
      const fn: Type = {
        kind: "function",
        effects: includeRowRequirements(expression.effects, nested.rowRequirements, expression.loc),
        parameters: expression.parameters.map(({ type }) => type),
        result: expression.result,
        loc: expression.loc,
      };
      return expression.typeParameters.length === 0 ? fn : { kind: "forall", parameters: expression.typeParameters, body: fn, loc: expression.loc };
    }
    case "let": {
      const value = infer(environment, expression.value, context);
      const nestedValues = new Map(context.values);
      if (expression.name !== "_") {nestedValues.set(expression.name, returnedValue(environment.aliases, value));}
      return infer(environment, expression.body, { ...context, values: nestedValues }, expected, tail, position);
    }
    case "match": { return inferMatch(environment, expression, context, expected, tail);
    }
    case "join": {
      for (const parameter of expression.parameters) {validateType(environment.aliases, environment.capabilities, parameter.type, context.types, new Set(context.capabilities.keys()));}
      const joins = new Map(context.joins);
      const join: JoinInfo = { parameters: expression.parameters, result: expected };
      joins.set(expression.name, join);
      const joinValues = new Map(context.values);
      for (const parameter of expression.parameters) {joinValues.set(parameter.name, parameter.type);}
      const joinType = infer(environment, expression.joinBody, { ...context, values: joinValues, joins }, expected, true);
      if (join.result === undefined) {join.result = joinType;}
      if (expected !== undefined) {requireAssignable(environment.aliases, joinType, expected, expression.joinBody.loc);}
      if (!environment.lmir) {
        const joinUsage = usage(expression.joinBody, new Set([...environment.functions.keys(), expression.name]));
        for (const parameter of expression.parameters) {requireLinear(parameter.name, joinUsage, parameter.loc);}
        for (const parameter of expression.parameters) {joinUsage.delete(parameter.name);}
        const captured = joinUsage.keys().next().value;
        if (captured !== undefined) {fail(expression.joinBody.loc, `linear value '${captured}' captured by recursive join; pass it as a join parameter`);}
        checkConsumptionOrder(expression.joinBody, expression.parameters.map(({ name }) => name), new Set([...environment.functions.keys(), expression.name]));
      }
      const result = expected ?? joinType;
      const bodyType = infer(environment, expression.body, { ...context, joins }, result, tail, position);
      requireAssignable(environment.aliases, bodyType, result, expression.body.loc);
      return result;
    }
    case "jump": {
      if (!tail) {fail(expression.loc, "jump is only allowed in tail position");}
      const join = context.joins.get(expression.name);
      if (join === undefined) {fail(expression.loc, `unknown join point '${expression.name}'`);}
      if (join.parameters.length !== expression.arguments.length) {fail(expression.loc, `join point expects ${join.parameters.length} argument(s)`);}
      expression.arguments.forEach((argument, index) => {
        const parameter = element(join.parameters, index, expression.loc);
        requireAssignable(environment.aliases, infer(environment, argument, context, parameter.type, false, "argument"), parameter.type, argument.loc);
      });
      return join.result ?? neverType(expression.loc);
    }
    case "with": {
      const handler = normalize(environment.aliases, infer(environment, expression.handler, context));
      if (handler.kind !== "handler") {fail(expression.handler.loc, "with requires a handler");}
      requireEffects(handler.effects, context, expression.handler.loc);
      const effects = new Set(context.effects);
      for (const capability of handler.capabilities) {effects.add(capability);}
      const handledEffects = new Set(context.handledEffects);
      for (const capability of handler.capabilities) {handledEffects.add(capability);}
      const capabilities = new Map(context.capabilities);
      for (const binding of expression.bindings) {
        if (!handler.capabilities.includes(binding.capability)) {fail(binding.loc, `handler does not implement capability '${binding.capability}'`);}
        if (capabilities.has(binding.name)) {fail(binding.loc, `duplicate capability variable '${binding.name}'`);}
        capabilities.set(binding.name, binding.capability);
      }
      const result: Type = { kind: "return", value: handler.result, loc: expression.loc };
      const bodyType = infer(environment, expression.body, { ...context, effects, handledEffects, capabilities }, result, tail, position);
      requireAssignable(environment.aliases, bodyType, result, expression.body.loc);
      return result;
    }
    case "abort": {
      const target = context.aborts.at(-1);
      if (target === undefined) {fail(expression.loc, "abort is only allowed directly in a handler clause");}
      requireAssignable(environment.aliases, infer(environment, expression.value, context, target), target, expression.value.loc);
      return neverType(expression.loc);
    }
  }
};
