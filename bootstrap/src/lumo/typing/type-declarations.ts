import type { Declaration, Type as SyntaxType, VariantFields } from "#src/lumo/syntax.ts";
import type { EnumDefinition, Type, TypeParameter, VariantDefinition } from "#src/lumo/typing/types.ts";
import { uniqueName, validateFields } from "#src/lumo/typing/signature-syntax.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { discriminants } from "#src/lumo/typing/discriminants.ts";
import { targetTypeName } from "#src/types/target-types.ts";

// The types a module declares: its enums, and the types its implicit caps leave to the target.

interface EnumHeader {
  readonly source: Extract<Declaration, { readonly kind: "enumDeclaration" }>;
  readonly environment: Scope;
  readonly definition: EnumDefinition;
  readonly addVariant: (variant: VariantDefinition) => void;
}
type CapDeclaration = Extract<Declaration, { readonly kind: "capDeclaration" }>;
type AliasDeclaration = Extract<Declaration, { readonly kind: "aliasDeclaration" }>;
type Resolve = (type: SyntaxType) => Type;

const fieldsOf = (source: VariantFields, resolve: Resolve): VariantDefinition["fields"] => {
  switch (source.kind) {
    case "unitFields": { return []; }
    case "positionalFields": { return source.fields.map((field) => ({ name: undefined, priv: field.priv, type: resolve(field.type), loc: field.loc })); }
    case "namedFields": { return source.fields.map((field) => ({ name: field.name, priv: field.priv, type: resolve(field.type), loc: field.loc })); }
    default: { const exhaustive: never = source; return exhaustive; }
  }
};
const completeEnum = ({ source, addVariant }: Readonly<EnumHeader>, resolve: Resolve): void => {
  const variantNames = new Set<string>();
  const values = discriminants(source.name, source.variants);
  const written = source.variants.some((variant) => variant.discriminant !== undefined);
  for (const [index, variant] of source.variants.entries()) {
    uniqueName(variantNames, variant, "variant");
    const fields = fieldsOf(variant.fields, resolve);
    validateFields(fields);
    const discriminant = values.at(index);
    addVariant({ name: variant.name, loc: variant.loc, style: variant.fields.kind, fields, ...discriminant === undefined ? {} : { discriminant, ...written ? {} : { implicit: true as const } } });
  }
};

// Whether an alias names an associated type of a cap at its own type parameters, as `type Vec[T] = Array[T].Vec` does.
const names = ({ type, typeParameters }: Readonly<AliasDeclaration>, cap: string, member: string): boolean => {
  if (type.kind !== "projectionType" || type.member !== member || type.base.kind !== "nameType" || type.base.name !== cap) { return false; }
  const args = type.base.arguments;
  return args.length === typeParameters.length && args.every((argument, index) => argument.kind === "nameType" && argument.name === typeParameters[index].name);
};
// The name of the alias that gives an associated type one.
const aliasOf = (declarations: readonly Declaration[], cap: string, member: string): string | undefined => declarations.flatMap((declaration) => declaration.kind === "aliasDeclaration" && names(declaration, cap, member) ? [declaration.name] : []).at(0);
const isImplicit = (declaration: Declaration): declaration is CapDeclaration => declaration.kind === "capDeclaration" && declaration.attributes.some(({ path }) => path.join(".") === "builtins.implicit");

// The types a module's implicit caps leave to the target (lumo.typ 타겟이 정하는 타입). An alias of one is its name; one without
// Keeps the cap's and the member's, `Array.Vec`.
const targetTypes = (declarations: readonly Declaration[], naming: Scope["options"]["naming"]): readonly EnumDefinition[] => declarations.filter((declaration) => isImplicit(declaration)).flatMap((cap) => cap.associated.map((member) => ({
  name: aliasOf(declarations, cap.name, member.name) ?? `${cap.name}.${member.name}`,
  loc: member.loc,
  typeParameters: cap.typeParameters.map(({ name, loc }): TypeParameter => ({ kind: "parameter", name, loc })),
  variants: [],
  target: { capability: cap.name, member: member.name },
  global: targetTypeName(cap.name, member.name),
  ...naming === undefined ? {} : { module: naming.module, package: naming.package },
})));
// The type a module's own implicit cap leaves to the target under the member's name.
const targetType = (environment: Scope, capability: string, member: string): EnumDefinition | undefined =>
  [...environment.enums.values()].find(({ target, module }) => target?.capability === capability && target.member === member && module === environment.options.naming?.module);

export { completeEnum, targetType, targetTypes };
export type { EnumHeader };
