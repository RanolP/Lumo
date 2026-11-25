import type { CapabilityReference, Comput, EffectReference, Loc, Pattern, Type, Value } from "#src/syntax.ts";
import { isValue } from "#src/syntax.ts";
import { capabilityMap, effectRowSet, effectSet, sameEffect, validateEffects } from "#src/effects/reference.ts";
import { freeNames } from "#src/scope/traverse.ts";
import { checkConsumptionOrder } from "#src/linearity/consumption.ts";
import { requireLinear, usage } from "#src/linearity/usage.ts";
import { element, fail } from "#src/diagnostic.ts";
import { assignable, operationAssignable, requireAssignable } from "#src/types/equivalence.ts";
import { describe } from "#src/types/describe.ts";
import { instantiate, isComputation, normalize } from "#src/types/normalize.ts";
import type { CheckContext, Environment, JoinInfo } from "#src/typing/context.ts";
import { neverType } from "#src/typing/context.ts";
import { availableEffects, includeRowRequirements, instantiateEffectRows, requireEffects } from "#src/effects/row.ts";
import { validateType, validateTypeParameters, validateValueType } from "#src/types/validate.ts";
import { substitute } from "#src/types/substitute.ts";
import type { TypedBundleEntry, TypedComput, TypedHandlerCapability, TypedMatchCase, TypedValue } from "#src/typing/typed.ts";

type ElaborateComput = (comput: Comput, context: CheckContext, hint: Type | undefined, tail: boolean) => TypedComput;

// The two sorts recurse into each other; helpers receive both through this pair instead of naming functions defined later.
interface Elaborate {
  readonly value: (value: Value, context: CheckContext, hint?: Type) => TypedValue;
  readonly comput: ElaborateComput;
}

type Of<Kind extends Comput["kind"]> = Extract<Comput, { kind: Kind }>;

const isNever = (type: Type): boolean => type.kind === "name" && type.name === "$never";

// Bidirectional check: the hint has already steered elaboration; a mismatch is reported at the term itself.
const checked = <Term extends { readonly type: Type; readonly loc: Loc }>(environment: Environment, typed: Term, type: Type): Term => {
  requireAssignable(environment.aliases, typed.type, type, typed.loc);
  return typed;
};

const scopeOf = (context: CheckContext): ReadonlySet<string> => new Set(context.capabilities.keys());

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

const elaborateThunk = (environment: Environment, expression: Extract<Value, { kind: "thunk" }>, context: CheckContext, hint: Type | undefined, comput: ElaborateComput): TypedValue => {
  const target = hint === undefined ? undefined : normalize(environment.aliases, hint);
  const expectedThunk = target?.kind === "thunk" ? target : undefined;
  let effects = expectedThunk?.effects;
  if (effects === undefined) {
    const inferredEffects = new Map<string, CapabilityReference>();
    comput(expression.body, {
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
  const body = comput(expression.body, {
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
  return { ...expression, body, type: { kind: "thunk", effects, computation: body.type, captures, loc: expression.loc } };
};

const elaborateValue = (environment: Environment, expression: Value, context: CheckContext, hint: Type | undefined, comput: ElaborateComput): TypedValue => {
  const value = (nested: Value, nestedHint?: Type): TypedValue => elaborateValue(environment, nested, context, nestedHint, comput);
  switch (expression.kind) {
    case "name": {
      const type = context.values.get(expression.name);
      if (type === undefined) {fail(expression.loc, `unknown value '${expression.name}'`);}
      return { ...expression, type };
    }
    case "tag": {
      const exact: Type = { kind: "tag", value: expression.value, loc: expression.loc };
      return { ...expression, type: hint !== undefined && assignable(environment.aliases, exact, hint) ? hint : exact };
    }
    case "tuple": {
      const expectedTuple = hint === undefined ? undefined : normalize(environment.aliases, hint);
      const targetItems = expectedTuple?.kind === "tuple" ? expectedTuple.items : [];
      const items = expression.items.map((item, index) => value(item, targetItems[index]));
      return { ...expression, items, type: { kind: "tuple", items: items.map(({ type }) => type), loc: expression.loc } };
    }
    case "thunk": { return elaborateThunk(environment, expression, context, hint, comput);
    }
    case "roll": {
      if (hint === undefined) {fail(expression.loc, "roll requires a target type assertion");}
      const target = normalize(environment.aliases, hint);
      if (target.kind !== "mu") {fail(expression.loc, "roll target must be an iso-recursive mu type");}
      const unfolded = substitute(target.body, new Map([[target.name, target]]));
      return { ...expression, value: checked(environment, value(expression.value, unfolded), unfolded), type: hint };
    }
    case "unroll": {
      const typed = value(expression.value);
      const source = normalize(environment.aliases, typed.type);
      if (source.kind !== "mu") {fail(expression.loc, "unroll requires an iso-recursive mu value");}
      return { ...expression, value: typed, type: substitute(source.body, new Map([[source.name, source]])) };
    }
    case "assert": {
      validateValueType(environment.aliases, environment.capabilities, expression.type, context.types, scopeOf(context), "an asserted value must have a value type");
      const typed = value(expression.value, expression.type);
      requireAssignable(environment.aliases, typed.type, expression.type, expression.loc);
      return { ...expression, value: typed };
    }
  }
};

const elaborateMatch = (environment: Environment, expression: Of<"match">, context: CheckContext, hint: Type | undefined, tail: boolean, elaborate: Elaborate): TypedComput => {
  const scrutinee = elaborate.value(expression.value, context);
  const source = normalize(environment.aliases, scrutinee.type);
  const variants = source.kind === "union" ? source.items : [source];
  const covered = new Set<number>();
  let result: Type | undefined;
  const cases: TypedMatchCase[] = [];
  for (const matchCase of expression.cases) {
    const matches = variants.map((variant, index) => patternBindings(environment, matchCase.pattern, normalize(environment.aliases, variant), index)).filter((item) => item !== undefined);
    if (matches.length === 0) {fail(matchCase.pattern.loc, "pattern cannot match the scrutinee type");}
    const values = new Map(context.values);
    for (const match of matches) {
      covered.add(match.index);
      for (const [name, type] of match.bindings) {values.set(name, type);}
    }
    const body = elaborate.comput(matchCase.body, { ...context, values }, hint ?? result, tail);
    cases.push({ ...matchCase, body });
    if (result === undefined || isNever(result)) {result = body.type;}
    else if (!isNever(body.type)) {requireAssignable(environment.aliases, body.type, result, matchCase.body.loc);}
    if (!environment.lmir) {
      const bodyUsage = usage(matchCase.body, new Set(environment.functions.keys()));
      const firstMatch = matches[0];
      if (firstMatch === undefined) {fail(matchCase.pattern.loc, "pattern cannot match the scrutinee type");}
      for (const name of firstMatch.bindings.keys()) {requireLinear(name, bodyUsage, matchCase.pattern.loc);}
    }
  }
  if (covered.size !== variants.length) {fail(expression.loc, `non-exhaustive match: covered ${covered.size} of ${variants.length} variant(s)`);}
  if (result === undefined) {fail(expression.loc, "match must have at least one case");}
  return { ...expression, value: scrutinee, cases, type: result };
};

// A value callee is implicitly forced only when it names a global function that no local shadows.
const elaborateCallee = (expression: Value | Comput, context: CheckContext, elaborate: Elaborate): { callee: TypedValue | TypedComput; type: Type } => {
  if (!isValue(expression)) {
    const callee = elaborate.comput(expression, context, undefined, false);
    return { callee, type: callee.type };
  }
  if (expression.kind === "name") {
    const type = context.values.get(expression.name);
    if (type === undefined) {fail(expression.loc, `unknown value '${expression.name}'`);}
    if (type.kind === "thunk" && type === context.globals.get(expression.name)) {return { callee: { ...expression, type }, type: type.computation };}
  }
  return fail(expression.loc, "only a global function name is forced implicitly; force a thunk with '{force f}(...)'");
};

const elaborateCall = (environment: Environment, expression: Of<"call">, context: CheckContext, elaborate: Elaborate): TypedComput => {
  for (const argument of expression.typeArguments) {
    validateValueType(environment.aliases, environment.capabilities, argument, context.types, scopeOf(context), "type arguments must be value types");
  }
  const { callee: typedCallee, type: calleeType } = elaborateCallee(expression.callee, context, elaborate);
  const originalCallee = normalize(environment.aliases, instantiate(environment.aliases, calleeType, expression.typeArguments, expression.loc));
  if (originalCallee.kind !== "function") {fail(expression.loc, "only a function can be applied");}
  if (originalCallee.parameters.length !== expression.arguments.length) {
    fail(expression.loc, `function expects ${originalCallee.parameters.length} argument(s), found ${expression.arguments.length}`);
  }
  const typedArguments = expression.arguments.map((argument, index) => elaborate.value(argument, context, element(originalCallee.parameters, index, expression.loc)));
  const callee = normalize(environment.aliases, instantiateEffectRows(originalCallee, availableEffects(context, expression.loc)));
  if (callee.kind !== "function") {throw new Error("internal error: effect-row substitution changed a function type");}
  requireEffects(callee.effects, context, expression.loc);
  const mayAbort = callee.effects.length > 0;
  expression.mayAbort = mayAbort;
  const named = callee.effects.filter((effect): effect is CapabilityReference & { name: string } => effect.kind === "capability" && effect.name !== undefined);
  if (named.length !== expression.capabilityArguments.length) {
    fail(expression.loc, `function expects ${named.length} named capability argument(s), found ${expression.capabilityArguments.length}`);
  }
  for (const parameter of named) {
    const argument = expression.capabilityArguments.find(({ name }) => name === parameter.name);
    if (argument === undefined) {fail(expression.loc, `missing named capability argument '${parameter.name}'`);}
    const capability = context.capabilities.get(argument.capability);
    if (capability === undefined) {fail(argument.loc, `unknown capability variable '${argument.capability}'`);}
    if (capability !== parameter.capability) {fail(argument.loc, `capability '${argument.capability}' has type ${capability}, expected ${parameter.capability}`);}
  }
  typedArguments.forEach((argument, index) => { checked(environment, argument, element(callee.parameters, index, expression.loc)); });
  return { ...expression, callee: typedCallee, arguments: typedArguments, mayAbort, type: callee.result };
};

const elaboratePerform = (environment: Environment, expression: Of<"perform">, context: CheckContext, elaborate: Elaborate): TypedComput => {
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
  const typedArguments = expression.arguments.map((argument, index) => elaborate.value(argument, context, element(operation.parameters, index, expression.loc)));
  const instantiated = normalize(environment.aliases, instantiateEffectRows(operation, availableEffects(context, expression.loc)));
  if (instantiated.kind !== "function") {throw new Error("internal error: effect-row substitution changed an operation type");}
  requireEffects(instantiated.effects, context, expression.loc);
  expression.operationEffects = instantiated.effects;
  expression.mayAbort = true;
  typedArguments.forEach((argument, index) => { checked(environment, argument, element(instantiated.parameters, index, expression.loc)); });
  return { ...expression, arguments: typedArguments, operationEffects: instantiated.effects, mayAbort: true, type: instantiated.result };
};

const elaborateHandler = (environment: Environment, expression: Of<"handler">, context: CheckContext, elaborate: Elaborate): TypedComput => {
  validateType(environment.aliases, environment.capabilities, expression.result, context.types, scopeOf(context));
  if (isComputation(environment.aliases, expression.result)) {fail(expression.result.loc, "handler result must be a value type");}
  const requiredEffects = new Map<string, EffectReference>();
  const capabilities: TypedHandlerCapability[] = expression.capabilities.map((implementation) => {
    const declared = environment.capabilities.get(implementation.capability);
    if (declared === undefined) {fail(implementation.loc, `unknown capability '${implementation.capability}'`);}
    if (declared.length !== implementation.entries.length) {fail(implementation.loc, `capability '${implementation.capability}' implementation is incomplete`);}
    const entries: TypedBundleEntry[] = implementation.entries.map((entry) => {
      if (entry.value.kind !== "function") {fail(entry.loc, "handler entries must be function expressions");}
      const expectedOperation = declared.find(({ tag }) => tag === entry.tag);
      if (expectedOperation === undefined) {fail(entry.loc, `capability '${implementation.capability}' has no operation '${entry.tag}'`);}
      const value = elaborate.comput(entry.value, { ...context, aborts: [...context.aborts, expression.result], allowFunctionAbort: true }, undefined, false);
      const clause = normalize(environment.aliases, value.type);
      const operation = normalize(environment.aliases, expectedOperation.type);
      if (clause.kind !== "function" || operation.kind !== "function" || !operationAssignable(environment.aliases, clause, operation)) {
        fail(entry.loc, `handler clause type mismatch: expected ${describe(environment.aliases, expectedOperation.type)}, found ${describe(environment.aliases, value.type)}`);
      }
      for (const effect of operation.effects) {
        if (effect.kind === "row" && !clause.effects.some((candidate) => candidate.kind === "row" && candidate.row === effect.row)) {
          fail(entry.loc, `handler clause must be polymorphic in effect row '..${effect.row}'`);
        }
      }
      for (const effect of clause.effects) {
        if (operation.effects.some((candidate) => sameEffect(effect, candidate)) || (effect.kind === "capability" && effect.name !== undefined)) {continue;}
        const key = effect.kind === "row" ? `..${effect.row}` : `${effect.name ?? ""}:${effect.capability}`;
        requiredEffects.set(key, effect);
      }
      return { ...entry, value };
    });
    return { ...implementation, entries };
  });
  const captures = freeNames(expression).capabilities.filter((name) => context.capabilities.has(name));
  const type: Type = { kind: "handler", result: expression.result, effects: [...requiredEffects.values()], capabilities: expression.capabilities.map(({ capability }) => capability), captures, loc: expression.loc };
  return { ...expression, capabilities, type };
};

const elaborateFunction = (environment: Environment, expression: Of<"function">, context: CheckContext, elaborate: Elaborate): TypedComput => {
  validateTypeParameters(expression.typeParameters);
  const nestedTypes = new Set(context.types);
  for (const parameter of expression.typeParameters) {nestedTypes.add(parameter.name);}
  validateEffects(environment.capabilities, expression.effects);
  const nestedCapabilities = new Set(capabilityMap(expression.effects).keys());
  for (const parameter of expression.parameters) {validateValueType(environment.aliases, environment.capabilities, parameter.type, nestedTypes, nestedCapabilities, "function parameters must be value types");}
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
  const body = checked(environment, elaborate.comput(expression.body, nested, expression.result, true), expression.result);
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
  return { ...expression, body, type: expression.typeParameters.length === 0 ? fn : { kind: "forall", parameters: expression.typeParameters, body: fn, loc: expression.loc } };
};

// Let binds only what a computation returns: its value must have type return T (or never return).
const elaborateLet = (environment: Environment, expression: Of<"let">, context: CheckContext, hint: Type | undefined, tail: boolean, elaborate: Elaborate): TypedComput => {
  const value = elaborate.comput(expression.value, context, undefined, false);
  const returned = normalize(environment.aliases, value.type);
  if (returned.kind !== "return" && !isNever(returned)) {
    fail(expression.value.loc, `let binds only a computation of type return T, found ${describe(environment.aliases, value.type)}`);
  }
  const nestedValues = new Map(context.values);
  if (expression.name !== "_") {nestedValues.set(expression.name, returned.kind === "return" ? returned.value : value.type);}
  const body = elaborate.comput(expression.body, { ...context, values: nestedValues }, hint, tail);
  return { ...expression, value, body, type: body.type };
};

const elaborateJoin = (environment: Environment, expression: Of<"join">, context: CheckContext, hint: Type | undefined, tail: boolean, elaborate: Elaborate): TypedComput => {
  for (const parameter of expression.parameters) {validateValueType(environment.aliases, environment.capabilities, parameter.type, context.types, scopeOf(context), "join parameters must be value types");}
  const joins = new Map(context.joins);
  const join: JoinInfo = { parameters: expression.parameters, result: hint };
  joins.set(expression.name, join);
  const joinValues = new Map(context.values);
  for (const parameter of expression.parameters) {joinValues.set(parameter.name, parameter.type);}
  const joinBody = elaborate.comput(expression.joinBody, { ...context, values: joinValues, joins }, hint, true);
  join.result ??= joinBody.type;
  if (hint !== undefined) {checked(environment, joinBody, hint);}
  if (!environment.lmir) {
    const joinUsage = usage(expression.joinBody, new Set([...environment.functions.keys(), expression.name]));
    for (const parameter of expression.parameters) {requireLinear(parameter.name, joinUsage, parameter.loc);}
    for (const parameter of expression.parameters) {joinUsage.delete(parameter.name);}
    const captured = joinUsage.keys().next().value;
    if (captured !== undefined) {fail(expression.joinBody.loc, `linear value '${captured}' captured by recursive join; pass it as a join parameter`);}
    checkConsumptionOrder(expression.joinBody, expression.parameters.map(({ name }) => name), new Set([...environment.functions.keys(), expression.name]));
  }
  const result = hint ?? joinBody.type;
  const body = checked(environment, elaborate.comput(expression.body, { ...context, joins }, result, tail), result);
  return { ...expression, joinBody, body, type: result };
};

const elaborateWith = (environment: Environment, expression: Of<"with">, context: CheckContext, tail: boolean, elaborate: Elaborate): TypedComput => {
  const typedHandler = elaborate.comput(expression.handler, context, undefined, false);
  const handler = normalize(environment.aliases, typedHandler.type);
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
  const body = checked(environment, elaborate.comput(expression.body, { ...context, effects, handledEffects, capabilities }, result, tail), result);
  return { ...expression, handler: typedHandler, body, type: result };
};

const elaborateComput = (environment: Environment, expression: Comput, context: CheckContext, hint: Type | undefined, tail: boolean, elaborate: Elaborate): TypedComput => {
  switch (expression.kind) {
    case "force": {
      const value = elaborate.value(expression.value, context);
      const type = normalize(environment.aliases, value.type);
      if (type.kind !== "thunk") {fail(expression.loc, "force requires a thunk");}
      requireEffects(type.effects, context, expression.loc);
      const mayAbort = type.effects.length > 0;
      expression.mayAbort = mayAbort;
      return { ...expression, value, mayAbort, type: type.computation };
    }
    case "return": {
      const target = hint === undefined ? undefined : normalize(environment.aliases, hint);
      const value = elaborate.value(expression.value, context, target?.kind === "return" ? target.value : undefined);
      return { ...expression, value, type: { kind: "return", value: value.type, loc: expression.loc } };
    }
    case "dup": {
      if (environment.lmir) {fail(expression.loc, `${expression.kind} is not part of LMIR`);}
      if (expression.value.kind !== "name") {fail(expression.loc, "dup requires a linear variable name");}
      const value = elaborate.value(expression.value, context);
      return { ...expression, value, type: { kind: "return", value: value.type, loc: expression.loc } };
    }
    case "drop": {
      if (environment.lmir) {fail(expression.loc, `${expression.kind} is not part of LMIR`);}
      const value = elaborate.value(expression.value, context);
      return { ...expression, value, type: { kind: "return", value: { kind: "tuple", items: [], loc: expression.loc }, loc: expression.loc } };
    }
    case "assert": {
      validateType(environment.aliases, environment.capabilities, expression.type, context.types, scopeOf(context));
      if (!isComputation(environment.aliases, expression.type)) {fail(expression.type.loc, "an asserted computation must have a computation type");}
      const value = elaborate.comput(expression.value, context, expression.type, tail);
      requireAssignable(environment.aliases, value.type, expression.type, expression.loc);
      return { ...expression, value };
    }
    case "call": { return elaborateCall(environment, expression, context, elaborate);
    }
    case "perform": { return elaboratePerform(environment, expression, context, elaborate);
    }
    case "bundleAccess": {
      const bundle = elaborate.comput(expression.bundle, context, undefined, false);
      const source = normalize(environment.aliases, bundle.type);
      if (source.kind !== "bundle") {fail(expression.loc, "bundle access requires a bundle computation");}
      const entry = source.entries.find(({ tag }) => tag === expression.tag);
      if (entry === undefined) {fail(expression.loc, `bundle has no '${expression.tag}' entry`);}
      return { ...expression, bundle, type: entry.type };
    }
    case "bundle": {
      const entries = expression.entries.map((entry): TypedBundleEntry => {
        const value = elaborate.comput(entry.value, context, undefined, false);
        const normalized = normalize(environment.aliases, value.type);
        if (normalized.kind !== "function" && normalized.kind !== "forall") {fail(entry.loc, "bundle entries must be functions");}
        return { ...entry, value };
      });
      return { ...expression, entries, type: { kind: "bundle", entries: entries.map(({ tag, value, loc }) => ({ tag, type: value.type, loc })), loc: expression.loc } };
    }
    case "handler": { return elaborateHandler(environment, expression, context, elaborate);
    }
    case "function": { return elaborateFunction(environment, expression, context, elaborate);
    }
    case "let": { return elaborateLet(environment, expression, context, hint, tail, elaborate);
    }
    case "match": { return elaborateMatch(environment, expression, context, hint, tail, elaborate);
    }
    case "join": { return elaborateJoin(environment, expression, context, hint, tail, elaborate);
    }
    case "jump": {
      if (!tail) {fail(expression.loc, "jump is only allowed in tail position");}
      const join = context.joins.get(expression.name);
      if (join === undefined) {fail(expression.loc, `unknown join point '${expression.name}'`);}
      if (join.parameters.length !== expression.arguments.length) {fail(expression.loc, `join point expects ${join.parameters.length} argument(s)`);}
      const typedArguments = expression.arguments.map((argument, index) => {
        const parameter = element(join.parameters, index, expression.loc);
        return checked(environment, elaborate.value(argument, context, parameter.type), parameter.type);
      });
      return { ...expression, arguments: typedArguments, type: join.result ?? neverType(expression.loc) };
    }
    case "with": { return elaborateWith(environment, expression, context, tail, elaborate);
    }
    case "abort": {
      const target = context.aborts.at(-1);
      if (target === undefined) {fail(expression.loc, "abort is only allowed directly in a handler clause");}
      return { ...expression, value: checked(environment, elaborate.value(expression.value, context, target), target), type: neverType(expression.loc) };
    }
  }
};

const elaborator = (environment: Environment): Elaborate => {
  const elaborate: Elaborate = {
    value: (value, context, hint) => elaborateValue(environment, value, context, hint, elaborate.comput),
    comput: (comput, context, hint, tail) => elaborateComput(environment, comput, context, hint, tail, elaborate),
  };
  return elaborate;
};

export const infer_v = (environment: Environment, value: Value, context: CheckContext): TypedValue => elaborator(environment).value(value, context);
export const check_v = (environment: Environment, value: Value, context: CheckContext, type: Type): TypedValue => checked(environment, elaborator(environment).value(value, context, type), type);
export const infer_c = (environment: Environment, comput: Comput, context: CheckContext, tail = false): TypedComput => elaborator(environment).comput(comput, context, undefined, tail);
export const check_c = (environment: Environment, comput: Comput, context: CheckContext, type: Type, tail = false): TypedComput => checked(environment, elaborator(environment).comput(comput, context, type, tail), type);
