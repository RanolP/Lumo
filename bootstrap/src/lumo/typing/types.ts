import type { Binding, Contract, Expression as ElaboratedExpression } from "#src/lumo/typing/elaborated.ts";
import type { DiscriminantValue, Expression as SourceExpression } from "#src/lumo/syntax.ts";
import type { FloatName } from "#src/types/floats.ts";
import { LiteralTypes } from "#src/lumo/typing/literal-types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import { isFloatName } from "#src/types/floats.ts";
import { isIntegerName } from "#src/types/integers.ts";

const computationType = (type: Type): FunctionType => {
  if (type.kind !== "function") { throw new Error("substitution changed a computation type"); }
  return type;
};
const mapTypeParameters = (type: Type, replace: (parameter: TypeParameter) => Type): Type => {
  switch (type.kind) {
    case "parameter": { return replace(type); }
    case "tuple": { return { kind: "tuple", elements: type.elements.map((element) => mapTypeParameters(element, replace)) }; }
    case "enum": { return { ...type, arguments: type.arguments.map((argument) => mapTypeParameters(argument, replace)) }; }
    case "function": { return { ...type, parameters: type.parameters.map((parameter) => mapTypeParameters(parameter, replace)), effects: type.effects.map((effect) => mapTypeParameters(effect, replace)), result: mapTypeParameters(type.result, replace) }; }
    case "box": { return { kind: "box", type: computationType(mapTypeParameters(type.type, replace)) }; }
    case "capability": { return type.arguments.length === 0 ? type : { ...type, arguments: type.arguments.map((argument) => mapTypeParameters(argument, replace)) }; }
    case "integer": case "float": case "primitive": case "unit": case "never": { return type; }
    default: { const exhaustive: never = type; return exhaustive; }
  }
};

// The function type with its type parameters named as the other's.
const renamedAs = (actual: FunctionType, expected: FunctionType): FunctionType => {
  const names = new Map(actual.typeParameters.map((parameter, index) => [parameter, expected.typeParameters[index]]));
  return computationType(mapTypeParameters(actual, (parameter) => names.get(parameter) ?? parameter));
};
// `mut` is part of a fn type: a call writes it, and the parameter's new value comes back.
const sameModes = (left: FunctionType, right: FunctionType): boolean => (left.modes ?? []).join(",") === (right.modes ?? []).join(",");
// `mut ` or `let ` before a parameter's type, nothing before a value's.
const markOf = (modes: FunctionType["modes"], index: number): string => { const mode = modes?.[index] ?? "value"; return mode === "value" ? "" : `${mode} `; };
// An integer type: uN or iN for any width N, usize or isize.
export interface IntegerType { readonly kind: "integer"; readonly name: string }
// F32 or f64.
export interface FloatType { readonly kind: "float"; readonly name: FloatName }
export type Mode = "value" | "computation";
export interface TypeParameter { readonly kind: "parameter"; readonly name: string; readonly loc: Loc }
export interface FunctionType {
  readonly kind: "function";
  readonly typeParameters: readonly TypeParameter[];
  readonly parameters: readonly Type[];
  readonly effects: readonly Type[];
  readonly result: Type;
  // Each parameter's mode, present only when some parameter is mut or let.
  readonly modes?: readonly ("value" | "mut" | "let")[];
  // The type parameters its own `[…]` writes, which a call's type arguments give; a type impl's fn has those of its impl too.
  readonly written?: readonly TypeParameter[];
}
export interface EnumDefinition {
  readonly name: string;
  // The module that declares the enum, which its variant tags name, and its LTIR type name; both default to the module being lowered and the enum's name.
  readonly module?: string;
  // The package of that module, which holds the unnamed impls whose instance has the enum as a head type.
  readonly package?: string;
  readonly global?: string;
  readonly loc: Loc;
  readonly typeParameters: readonly TypeParameter[];
  readonly variants: readonly VariantDefinition[];
}
// A cap declared in Lumo. No Lumo handler exists yet, so code the build supplies for each target implements it.
export interface CapabilityDefinition {
  readonly name: string;
  // Its LTIR name; defaults to the name.
  readonly global?: string;
  // The module that declares the cap, and its package, which holds the cap's unnamed impls; default to the module being lowered.
  readonly module?: string;
  readonly package?: string;
  readonly loc: Loc;
  // An implicit cap (core's Trap and Add) is required without being written in effects; only core declares one.
  readonly implicit: boolean;
  readonly typeParameters: readonly TypeParameter[];
  // The last of its type parameters, `type Output;`: an impl gives them, and a caller infers them from the others.
  readonly associated: readonly TypeParameter[];
  // A trap operation, whose result is !, ends the process without aborting. An operation declared `fn!` may abort: only
  // Its clauses abort, to the with that chose their impl, and what performs it may not return. An inherited one is a super's.
  readonly operations: readonly { readonly name: string; readonly loc: Loc; readonly signature: FunctionType; readonly parameterNames: readonly (string | undefined)[]; readonly trap: boolean; readonly aborts: boolean; readonly inherited?: true }[];
  // The super instances, over the cap's own type parameters: `cap Ord: PartialOrd` has `PartialOrd[Self]`.
  readonly supers: readonly CapabilityType[];
}
// An impl: a handler for one cap instance, which a function taking the impl's bounds builds. Each method is a function
// Whose effects are the bounds; an unnamed impl is the default for its instance, a named one is chosen by its name.
export interface ImplDefinition {
  readonly name: string | undefined;
  // The LTIR name of the function that builds the handler.
  readonly global: string;
  // The module that declares the impl, and its package; default to the module being lowered.
  readonly module?: string;
  readonly package?: string;
  readonly loc: Loc;
  readonly typeParameters: readonly TypeParameter[];
  readonly requirements: readonly Type[];
  readonly instance: Extract<Type, { readonly kind: "capability" }>;
  readonly methods: readonly { readonly operation: string; readonly binding: Binding }[];
  // `abort R` on a named impl: the type of the value its clauses abort with, over its type parameters.
  readonly abort?: Type;
  // The type whose type impl holds the named impl, by its enum or built-in name: `Option.capture()` names it.
  readonly owner?: EnumDefinition | string;
  // An impl written in a with, `with AllocError { fn! … }`: its fns, checked where the with is, which the with's handler
  // Runs as its clauses in place.
  readonly inline?: readonly InlineMethod[];
  // An impl the compiler makes for a cap's super, whose instance it makes from the cap's, its one requirement (views.ts).
  readonly view?: true;
}
export interface InlineMethod {
  readonly operation: string;
  readonly signature: FunctionType;
  readonly parameters: readonly Binding[];
  readonly body: ElaboratedExpression;
  readonly aborts: boolean;
  readonly contract?: Contract;
  readonly loc: Loc;
}
export type CapabilityType = Extract<Type, { readonly kind: "capability" }>;
// How a call meets a requirement its enclosing function lacks: an unnamed impl at type arguments. Each of the impl's
// Requirements comes from the enclosing function (undefined) or from another resolution.
export interface Resolution {
  readonly impl: ImplDefinition;
  readonly instance: CapabilityType;
  readonly typeArguments: readonly Type[];
  readonly requirements: readonly (Resolution | undefined)[];
  // Set when an enclosing with chose the impl: the with installs its handler, so the resolution takes neither type
  // Arguments nor requirements, and only names the instance.
  readonly chosen?: true;
}
export interface VariantDefinition {
  readonly name: string;
  readonly loc: Loc;
  // Set on every variant of an enum that writes a discriminant on any of them.
  readonly discriminant?: DiscriminantValue;
  // Set when the enum writes none: the value is only the number C holds the variant as.
  readonly implicit?: true;
  readonly style: "unitFields" | "positionalFields" | "namedFields";
  // A priv field is seen only in the module of the enum, EnumDefinition.module.
  readonly fields: readonly { readonly name: string | undefined; readonly priv: boolean; readonly type: Type; readonly loc: Loc }[];
}
// An opaque type the compiler defines. String holds Unicode scalar values in a layout its target chooses; Block is
// Memory an allocator gave and Region a cell that owns one, which only core names.
export interface PrimitiveType { readonly kind: "primitive"; readonly name: "String" | "Block" | "Region" }
export type Type = { readonly kind: "tuple"; readonly elements: readonly Type[] } | IntegerType | FloatType | PrimitiveType | { readonly kind: "unit" } | TypeParameter
  // `!`, the result of a computation that does not return.
  | { readonly kind: "never" }
  | { readonly kind: "enum"; readonly definition: EnumDefinition; readonly arguments: readonly Type[] }
  | FunctionType | { readonly kind: "box"; readonly type: FunctionType }
  // A cap instance, which appears only as an unnamed effect: `{Clock}`, `{PartialEq[T]}`.
  | { readonly kind: "capability"; readonly definition: CapabilityDefinition; readonly arguments: readonly Type[] };

export const modeOf = (type: Type): Mode => type.kind === "function" ? "computation" : "value";
export const integerType = (name: string): IntegerType | undefined => isIntegerName(name) ? { kind: "integer", name } : undefined;
export const numberType = (name: string): IntegerType | FloatType | undefined => isFloatName(name) ? { kind: "float", name } : integerType(name);
// A type the compiler defines under a name: the number types and String, and in core Block and Region.
export const builtinType = (name: string, inCore = false): IntegerType | FloatType | PrimitiveType | undefined =>
  name === "String" || (inCore && (name === "Block" || name === "Region")) ? { kind: "primitive", name } : numberType(name);
export const typeName = (type: Type): string => {
  switch (type.kind) {
    case "integer": case "float": case "primitive": case "parameter": { return type.name; }
    case "unit": case "never": { return type.kind === "unit" ? "()" : "!"; }
    case "tuple": { return `(${type.elements.map(typeName).join(", ")}${type.elements.length === 1 ? "," : ""})`; }
    case "enum": { return type.definition.name + (type.arguments.length === 0 ? "" : `[${type.arguments.map(typeName).join(", ")}]`); }
    case "box": { return `box ${typeName(type.type)}`; }
    case "capability": { return type.definition.name + (type.arguments.length === 0 ? "" : `[${type.arguments.map(typeName).join(", ")}]`); }
    case "function": { return `fn(${type.parameters.map((parameter, index) => `${markOf(type.modes, index)}${typeName(parameter)}`).join(", ")}) -> ${typeName(type.result)}`; }
    default: { const exhaustive: never = type; return exhaustive; }
  }
};
export const parametersIn = (type: Type): readonly TypeParameter[] => {
  const found: TypeParameter[] = [];
  mapTypeParameters(type, (parameter) => { found.push(parameter); return parameter; });
  return found;
};
export const substitute = (type: Type, substitutions: Readonly<ReadonlyMap<TypeParameter, Type>>): Type => mapTypeParameters(type, (parameter) => substitutions.get(parameter) ?? parameter);
export { bug } from "#src/diagnostic.ts";
export const fail = (loc: Loc, message: string): never => { throw new LumoSyntaxError(loc, message); };
// The text of a string without a prefix or interpolation, which is a String; prefixes (UDLs) and interpolation come later.
export const stringValue = (source: Extract<SourceExpression, { readonly kind: "string" }>): string => source.prefix === ""
  ? source.parts.map((part) => part.kind === "literal" ? part.value : fail(part.loc, "string interpolation is not yet supported in elaboration")).join("")
  : fail(source.loc, `string prefix ${source.prefix} is not yet supported in elaboration`);
export const valueTypeArgument = (type: Type, loc: Loc): Type => {
  if (type.kind === "function") { fail(loc, "a computation type argument needs box"); }
  return type;
};
export const TypeInference = class {
  private readonly substitutions = new Map<TypeParameter, Type>();
  private readonly flexible = new Set<TypeParameter>();
  public readonly literals: Readonly<LiteralTypes> = new LiteralTypes((type) => this.resolve(type), (type) => type.kind === "parameter" && this.flexible.has(type));

  public resolve(type: Type): Type {
    return mapTypeParameters(type, (parameter) => {
      const replacement = this.substitutions.get(parameter);
      return replacement === undefined ? parameter : this.resolve(replacement);
    });
  }
  public literal(loc: Loc, real = false): TypeParameter {
    const parameter: TypeParameter = { kind: "parameter", name: real ? "real literal" : "integer literal", loc };
    this.flexible.add(parameter);
    this.literals.add(parameter, real);
    return parameter;
  }
  public instantiate(parameters: readonly TypeParameter[], loc: Loc): Readonly<ReadonlyMap<TypeParameter, Type>> {
    return new Map(parameters.map((parameter) => {
      const fresh: TypeParameter = { kind: "parameter", name: parameter.name, loc };
      this.flexible.add(fresh);
      return [parameter, fresh];
    }));
  }
  // Whether inference has fixed every part of the type.
  public settled(type: Type): boolean { return !parametersIn(this.resolve(type)).some((parameter) => this.flexible.has(parameter)); }
  public defaultLiterals(defaultInteger: IntegerType): void {
    for (const [literal, type] of this.literals.defaults(defaultInteger)) {
      const resolved = this.resolve(literal);
      if (resolved.kind === "parameter" && this.flexible.has(resolved)) { this.assign(resolved, type, literal.loc); }
      else if (!this.literals.numeric(resolved) || (type.kind === "float" && resolved.kind === "integer")) { fail(literal.loc, `${literal.name} requires a ${type.kind === "float" ? "float" : "number"} type, got ${typeName(resolved)}`); }
    }
  }
  public complete(): void {
    for (const parameter of this.flexible) {
      const resolved = this.resolve(parameter);
      if (resolved.kind === "parameter" && this.flexible.has(resolved)) { fail(parameter.loc, `cannot infer type argument ${parameter.name}; unconstrained type arguments are not yet specified`); }
    }
  }
  // A value of type ! never exists, so a call whose result is ! fits any slot and fixes nothing in it.
  public compatible(expected: Type, actual: Type, loc: Loc): void {
    const slot = this.resolve(expected);
    const value = this.resolve(actual);
    if (value.kind === "never") { return; }
    if (slot.kind === "box" && value.kind === "function") { this.unify(slot.type, value, loc); }
    else if (slot.kind === "function" && value.kind === "box") { this.unify(slot, value.type, loc); }
    else { this.unify(slot, value, loc); }
  }
  public unify(left: Type, right: Type, loc: Loc): void {
    const expected = this.resolve(left);
    const actual = this.resolve(right);
    if (expected === actual || this.equal(expected, actual)) { return; }
    if (expected.kind === "parameter" && this.flexible.has(expected)) { this.assign(expected, actual, loc); }
    else if (actual.kind === "parameter" && this.flexible.has(actual)) { this.assign(actual, expected, loc); }
    else { this.unifyStructure(expected, actual, loc); }
  }
  private assign(parameter: TypeParameter, type: Type, loc: Loc): void {
    if (this.occurs(parameter, type)) { fail(loc, "recursive type argument inference is not yet specified"); }
    this.substitutions.set(parameter, valueTypeArgument(type, loc));
  }
  private unifyStructure(expected: Type, actual: Type, loc: Loc): void {
    if (expected.kind === "tuple" && actual.kind === "tuple") { this.unifyList(expected.elements, actual.elements, loc); }
    else if (expected.kind === "box" && actual.kind === "box") { this.unify(expected.type, actual.type, loc); }
    else if ((expected.kind === "enum" || expected.kind === "capability") && actual.kind === expected.kind && expected.definition === actual.definition) { this.unifyList(expected.arguments, actual.arguments, loc); }
    else if (expected.kind === "function" && actual.kind === "function") { this.unifyFunctions(expected, actual, loc); }
    else { fail(loc, `type mismatch: expected ${typeName(expected)}, got ${typeName(actual)}`); }
  }
  private unifyList(expected: readonly Type[], actual: readonly Type[], loc: Loc): void {
    if (expected.length !== actual.length) { fail(loc, "type arity mismatch"); }
    for (const [index, type] of expected.entries()) { this.unify(type, actual[index], loc); }
  }
  private unifyFunctions(expected: FunctionType, actual: FunctionType, loc: Loc): void {
    if (expected.typeParameters.length !== actual.typeParameters.length) { fail(loc, "function type parameter arity mismatch"); }
    const renamed = renamedAs(actual, expected);
    if (!sameModes(expected, renamed)) { fail(loc, `type mismatch: expected ${typeName(expected)}, got ${typeName(renamed)}`); }
    this.unifyList(expected.parameters, renamed.parameters, loc);
    this.unify(expected.result, renamed.result, loc);
    if (!this.sameEffects(expected.effects, renamed.effects)) { fail(loc, "function effect types differ; effect subtyping is not yet specified"); }
  }
  public sameEffects(expected: readonly Type[], actual: readonly Type[]): boolean {
    return expected.every((effect) => actual.some((other) => this.equal(effect, other))) && actual.every((effect) => expected.some((other) => this.equal(effect, other)));
  }
  public equal(left: Type, right: Type): boolean {
    const expected = this.resolve(left);
    return this.equalStructure(expected, this.resolve(right));
  }
  private equalStructure(expected: Type, actual: Type): boolean {
    switch (expected.kind) {
      case "unit": case "never": case "integer": case "float": case "primitive": { return actual.kind === expected.kind && typeName(actual) === typeName(expected); }
      case "tuple": { return actual.kind === "tuple" && this.equalList(expected.elements, actual.elements); }
      case "enum": case "capability": { return actual.kind === expected.kind && expected.definition === actual.definition && this.equalList(expected.arguments, actual.arguments); }
      case "box": { return actual.kind === "box" && this.equal(expected.type, actual.type); }
      case "function": { return actual.kind === "function" && expected.typeParameters.length === actual.typeParameters.length && this.equalFunctions(expected, renamedAs(actual, expected)); }
      case "parameter": { return expected === actual; }
      default: { const exhaustive: never = expected; return exhaustive; }
    }
  }
  private equalList(expected: readonly Type[], actual: readonly Type[]): boolean { return expected.length === actual.length && expected.every((type, index) => this.equal(type, actual[index])); }
  // Resolving a fn type makes a new one, so two are the same by their parts, as unifyFunctions has it.
  private equalFunctions(expected: FunctionType, renamed: FunctionType): boolean {
    return sameModes(expected, renamed) && this.equalList([...expected.parameters, expected.result], [...renamed.parameters, renamed.result]) && this.sameEffects(expected.effects, renamed.effects);
  }
  private occurs(parameter: TypeParameter, type: Type): boolean {
    const resolved = this.resolve(type);
    switch (resolved.kind) {
      case "parameter": { return resolved === parameter; }
      case "tuple": { return resolved.elements.some((element) => this.occurs(parameter, element)); }
      case "enum": case "capability": { return resolved.arguments.some((argument) => this.occurs(parameter, argument)); }
      case "box": { return this.occurs(parameter, resolved.type); }
      case "function": { return [...resolved.parameters, ...resolved.effects, resolved.result].some((part) => this.occurs(parameter, part)); }
      case "integer": case "float": case "primitive": case "unit": case "never": { return false; }
      default: { const exhaustive: never = resolved; return exhaustive; }
    }
  }
};
