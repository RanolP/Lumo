import type { CapabilityDefinition, EnumDefinition, FunctionType, Type, VariantDefinition } from "#src/lumo/typing/types.ts";
import type { Condition, Declaration, MethodDeclaration, Signature, Type as SyntaxType, TypeParameter } from "#src/lumo/syntax.ts";
import { inlineOf, isInline } from "#src/inline.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import type { Inline } from "#src/syntax.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { fail } from "#src/lumo/typing/types.ts";

// A cap that writes `Self` in an operation takes Self as its first type parameter.
const mentionsSelf = (source: SyntaxType): boolean => {
  switch (source.kind) {
    case "nameType": { return (source.name === "Self" && source.arguments.length === 0) || source.arguments.some((argument) => mentionsSelf(argument)); }
    case "projectionType": { return mentionsSelf(source.base) || source.arguments.some((argument) => mentionsSelf(argument)); }
    case "tupleType": { return source.elements.some((element) => mentionsSelf(element)); }
    case "boxType": { return mentionsSelf(source.type); }
    case "arrayType": { return mentionsSelf(source.element); }
    case "functionType": { return [...source.parameters.map((parameter) => parameter.type), ...source.effects, source.result].some((part) => mentionsSelf(part)); }
    case "unitType": case "neverType": { return false; }
    default: { const exhaustive: never = source; return exhaustive; }
  }
};
export const signatureMentionsSelf = (source: Signature): boolean => [...source.parameters.map((parameter) => parameter.type), ...source.effects, source.result].some((part) => mentionsSelf(part));
// Only a function's type parameters take bounds.
// A fn takes two attributes. `#[test]` marks a test lumo test runs: it takes no type or value parameters and returns ().
// `#[inline]`, `#[inline(always)]` and `#[inline(never)]` say whether the optimizer inlines its calls (#src/inline.ts).
export const fnAttributes = (source: Extract<Declaration, { readonly kind: "functionDeclaration" }>): Inline | undefined => {
  for (const attribute of (source.attributes ?? []).filter((written) => !isInline(written))) {
    const name = attribute.path.join(".");
    if (name !== "test") { fail(attribute.loc, `unknown attribute ${name} here`); }
    if (attribute.arguments.length > 0) { fail(attribute.loc, `attribute ${name} takes no arguments`); }
    if (source.typeParameters.length > 0 || source.parameters.length > 0 || source.result.kind !== "unitType") { fail(source.loc, "a #[test] fn takes no type or value parameters and returns ()"); }
  }
  return inlineOf(source.attributes ?? [], fail);
};
// A method of an impl or a type takes only the inline attributes, which say what they say of a fn.
export const methodAttributes = (method: Readonly<MethodDeclaration>): Inline | undefined => {
  const other = (method.attributes ?? []).find((written) => !isInline(written));
  if (other !== undefined) { fail(other.loc, `unknown attribute ${other.path.join(".")} here`); }
  return inlineOf(method.attributes ?? [], fail);
};

export const unbounded = (parameters: readonly TypeParameter[]): void => {
  for (const parameter of parameters) { if (parameter.bounds.length > 0) { fail(parameter.loc, "only a function's type parameters take bounds"); } }
};
// Parameters of one signature have distinct names.
export const parameterNames = (source: Signature): void => {
  const names = new Set<string>();
  for (const parameter of source.parameters.filter((candidate) => candidate.name !== undefined)) {
    if (parameter.name !== undefined && names.has(parameter.name)) { fail(parameter.loc, `duplicate parameter ${parameter.name}`); }
    if (parameter.name !== undefined) { names.add(parameter.name); }
  }
};
// `util.Clock` names a cap of an imported module.
export const capabilityProjection = (source: SyntaxType, environment: Readonly<{ readonly imported: (name: string) => { readonly capabilities: ReadonlyMap<string, CapabilityDefinition> } | undefined }>): CapabilityDefinition | undefined => {
  if (source.kind !== "projectionType" || source.base.kind !== "nameType" || source.base.arguments.length > 0) { return undefined; }
  return environment.imported(source.base.name)?.capabilities.get(source.member);
};
export const uniqueName = (names: Readonly<Set<string>>, node: { readonly name: string; readonly loc: Loc }, description: string): void => {
  const { name, loc } = node;
  if (names.has(name)) { fail(loc, `duplicate ${description} ${name}`); }
  names.add(name);
};
// A variant's named fields are distinct, and a computation in a field needs box.
export const validateFields = (fields: VariantDefinition["fields"]): void => {
  const names = new Set<string>();
  for (const field of fields) {
    if (field.name !== undefined) { uniqueName(names, { name: field.name, loc: field.loc }, "field"); }
    if (field.type.kind === "function") { fail(field.loc, "computation in a data field requires box"); }
  }
};
// A struct's where, whose names resolve with the struct's type parameters.
export interface InvariantHeader { readonly definition: EnumDefinition; readonly environment: Scope; readonly condition: Condition }
export interface FunctionHeader {
  readonly source: Extract<Declaration, { readonly kind: "functionDeclaration" }>;
  readonly environment: Scope;
  readonly signature: FunctionType;
  readonly binding: Binding;
  // What the fn's inline attribute asks, when it writes one.
  readonly inline?: Inline;
  // A fn! method of an impl that may abort: the type of the value its abort ends the with with. Any other method of an
  // Impl tells why it may not abort.
  readonly abort?: Type;
  readonly abortRefused?: string;
}
export const bindParameters = (source: Signature, signature: FunctionType, environment: Scope): readonly Binding[] => source.parameters.map((parameter, index) => {
  if (parameter.name === undefined) { return fail(parameter.loc, "unnamed declaration parameters are not yet specified"); }
  const binding: Binding = { kind: "parameter", name: parameter.name, type: signature.parameters[index], loc: parameter.loc, mutable: parameter.mode !== "value", ...parameter.mode === "value" ? {} : { mode: parameter.mode } };
  environment.bindUnique(binding);
  return binding;
});
