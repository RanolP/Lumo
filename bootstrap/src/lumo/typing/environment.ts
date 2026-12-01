import type { Declaration, Module, Signature, Type as SyntaxType, VariantFields } from "#src/lumo/syntax.ts";
import type { EnumDefinition, FunctionType, Type, TypeParameter, VariantDefinition } from "#src/lumo/typing/types.ts";
import { fail, integerType, substitute, valueTypeArgument } from "#src/lumo/typing/types.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";

const parameterNames = (source: Signature): void => {
  const names = new Set<string>();
  for (const parameter of source.parameters.filter((candidate) => candidate.name !== undefined)) {
    if (parameter.name !== undefined && names.has(parameter.name)) { fail(parameter.loc, `duplicate parameter ${parameter.name}`); }
    if (parameter.name !== undefined) { names.add(parameter.name); }
  }
};
const uniqueName = (names: Readonly<Set<string>>, node: { readonly name: string; readonly loc: Loc }, description: string): void => {
  const { name, loc } = node;
  if (names.has(name)) { fail(loc, `duplicate ${description} ${name}`); }
  names.add(name);
};
const validateFields = (fields: VariantDefinition["fields"]): void => {
  const names = new Set<string>();
  for (const field of fields) {
    if (field.name !== undefined) { uniqueName(names, { name: field.name, loc: field.loc }, "field"); }
    if (field.type.kind === "function") { fail(field.loc, "computation in a data field requires box"); }
  }
};
interface EnumHeader {
  readonly source: Extract<Declaration, { readonly kind: "enumDeclaration" }>;
  readonly environment: Scope;
  readonly definition: EnumDefinition;
  readonly addVariant: (variant: VariantDefinition) => void;
}

export const Environment = class EnvironmentScope {
  public readonly enums: Readonly<Map<string, EnumDefinition>>;
  public readonly functions: Readonly<Map<string, Binding>>;
  public readonly types: Readonly<Map<string, TypeParameter>> = new Map();
  public readonly aliases: Readonly<Map<string, { readonly source: Extract<Declaration, { readonly kind: "aliasDeclaration" }>; readonly environment: Scope; readonly parameters: readonly TypeParameter[] }>>;
  public readonly resolvedAliases: Readonly<Map<string, Type>>;
  public readonly expanding: Readonly<Set<string>>;
  private readonly locals: Readonly<Map<string, Binding>> = new Map();
  private readonly parent: Readonly<EnvironmentScope> | undefined;
  public constructor(parent?: Readonly<EnvironmentScope>) {
    this.parent = parent;
    this.aliases = parent?.aliases ?? new Map();
    this.resolvedAliases = parent?.resolvedAliases ?? new Map();
    this.expanding = parent?.expanding ?? new Set();
    this.enums = parent?.enums ?? new Map<string, EnumDefinition>();
    this.functions = parent?.functions ?? new Map<string, Binding>();
  }
  public local(name: string): Binding | undefined { return this.locals.get(name) ?? this.parent?.local(name) ?? this.functions.get(name); }
  public typeParameter(name: string): TypeParameter | undefined { return this.types.get(name) ?? this.parent?.typeParameter(name); }
  public bindLocal(binding: Binding): void {
    // Sequential lets shadow parameters and earlier lets; binding identity preserves earlier references.
    this.locals.set(binding.name, binding);
  }
  public bindUnique(binding: Binding): void {
    if (this.locals.has(binding.name)) { fail(binding.loc, `duplicate parameter or pattern binding ${binding.name}`); }
    this.locals.set(binding.name, binding);
  }
  public bindType(name: string, loc: Loc): TypeParameter {
    if (this.types.has(name)) { fail(loc, `duplicate type parameter ${name}`); }
    const parameter: TypeParameter = { kind: "parameter", name, loc };
    this.types.set(name, parameter);
    return parameter;
  }
  private namedType(source: Extract<SyntaxType, { readonly kind: "nameType" }>, environment: Scope): Type {
    const simple = environment.typeParameter(source.name) ?? integerType(source.name);
    if (simple !== undefined) { return source.arguments.length > 0 ? fail(source.loc, `wrong type arity for ${source.name}`) : simple; }
    const alias = this.aliases.get(source.name);
    if (alias !== undefined) {
      return this.applyAlias(source, environment, alias.parameters);
    }
    return this.enumType(source, environment);
  }
  private enumType(source: Extract<SyntaxType, { readonly kind: "nameType" }>, environment: Scope): Type {
    const definition = environment.enums.get(source.name);
    if (definition === undefined) { return fail(source.loc, `unknown type ${source.name}`); }
    if (source.arguments.length !== definition.typeParameters.length) { fail(source.loc, `wrong type arity for ${source.name}`); }
    return { kind: "enum", definition, arguments: source.arguments.map((argument) => valueTypeArgument(this.resolveType(argument, environment), argument.loc)) };
  }
  private applyAlias(source: Extract<SyntaxType, { readonly kind: "nameType" }>, environment: Scope, parameters: readonly TypeParameter[]): Type {
    if (source.arguments.length !== parameters.length) { return fail(source.loc, `wrong type arity for ${source.name}`); }
    const type = this.aliasType(source.name);
    const args = source.arguments.map((argument) => valueTypeArgument(this.resolveType(argument, environment), argument.loc));
    return substitute(type, new Map(parameters.map((parameter, index) => [parameter, args[index]])));
  }
  private aliasType(name: string): Type {
    const alias = this.aliases.get(name);
    if (alias === undefined) { throw new Error("missing alias declaration"); }
    const resolved = this.resolvedAliases.get(name);
    if (resolved !== undefined) { return resolved; }
    return this.expandAlias(name, alias);
  }
  private expandAlias(name: string, alias: NonNullable<ReturnType<typeof this.aliases.get>>): Type {
    if (this.expanding.has(name)) { return fail(alias.source.loc, `recursive type alias ${name}`); }
    this.expanding.add(name);
    const type = this.resolveType(alias.source.type, alias.environment);
    this.expanding.delete(name);
    this.resolvedAliases.set(name, type);
    return type;
  }
  public resolveType(source: SyntaxType, environment: Scope): Type {
    switch (source.kind) {
      case "unitType": { return { kind: "unit" }; }
      case "tupleType": { return { kind: "tuple", elements: source.elements.map((element) => valueTypeArgument(this.resolveType(element, environment), element.loc)) }; }
      case "arrayType": case "projectionType": { return fail(source.loc, `${source.kind === "arrayType" ? "arrays" : "associated-type projection"} not yet supported in elaboration`); }
      case "boxType": { return this.box(source, environment); }
      case "functionType": { return this.resolveSignature(source, new Environment(environment)); }
      case "nameType": { return this.namedType(source, environment); }
      default: { const exhaustive: never = source; return exhaustive; }
    }
  }
  private box(source: Extract<SyntaxType, { readonly kind: "boxType" }>, environment: Scope): Type {
    const type = this.resolveType(source.type, environment);
    if (type.kind !== "function") { return fail(source.loc, `box requires a computation type, got ${type.kind === "integer" ? type.name : type.kind}`); }
    return { kind: "box", type };
  }
  public resolveSignature(source: Signature, environment: Scope): FunctionType {
    const typeParameters = source.typeParameters.map((parameter) => environment.bindType(parameter.name, parameter.loc));
    parameterNames(source);
    const parameters = source.parameters.map((parameter) => this.resolveType(parameter.type, environment));
    const effects = source.effects.map((effect) => this.resolveType(effect, environment));
    const result = this.resolveType(source.result, environment);
    if (result.kind === "function") { fail(source.result.loc, "returning a computation requires box"); }
    return { kind: "function", typeParameters, parameters, effects, result };
  }
  private fieldsOf(source: VariantFields, environment: Scope): VariantDefinition["fields"] {
    switch (source.kind) {
      case "unitFields": { return []; }
      case "positionalFields": { return source.fields.map((type) => ({ name: undefined, type: this.resolveType(type, environment), loc: type.loc })); }
      case "namedFields": { return source.fields.map((field) => ({ name: field.name, type: this.resolveType(field.type, environment), loc: field.loc })); }
      default: { const exhaustive: never = source; return exhaustive; }
    }
  }
  private completeEnum(header: Readonly<EnumHeader>): void {
    const variantNames = new Set<string>();
    for (const variant of header.source.variants) {
      uniqueName(variantNames, variant, "variant");
      const fields = this.fieldsOf(variant.fields, header.environment);
      validateFields(fields);
      header.addVariant({ name: variant.name, loc: variant.loc, style: variant.fields.kind, fields });
    }
  }
  private enumHeader(source: EnumHeader["source"]): EnumHeader {
    const scope = new Environment(this);
    const typeParameters = source.typeParameters.map((parameter) => scope.bindType(parameter.name, parameter.loc));
    const variants: VariantDefinition[] = [];
    const definition: EnumDefinition = { name: source.name, loc: source.loc, typeParameters, variants };
    this.enums.set(source.name, definition);
    return { source, environment: scope, definition, addVariant: (variant: VariantDefinition): void => { variants.push(variant); } };
  }
  private aliasHeader(source: Extract<Declaration, { readonly kind: "aliasDeclaration" }>): void {
    const environment = new Environment(this);
    const parameters = source.typeParameters.map((parameter) => environment.bindType(parameter.name, parameter.loc));
    this.aliases.set(source.name, { source, environment, parameters });
  }
  private functionHeader(source: FunctionHeader["source"], environment: Scope): FunctionHeader {
    const scope = new Environment(environment);
    const signature = this.resolveSignature(source, scope);
    const binding: Binding = { kind: "function", name: source.name, type: signature, loc: source.loc };
    environment.functions.set(source.name, binding);
    return { source, environment: scope, signature, binding };
  }
  public module(module: Module): { readonly enums: readonly EnumDefinition[]; readonly functions: readonly FunctionHeader[] } {
    const names = new Set<string>();
    const declarations = module.declarations.map((declaration) => {
      if (declaration.kind === "importDeclaration") { return fail(declaration.loc, "imports are not yet supported in elaboration"); }
      uniqueName(names, declaration, "top-level name");
      if (integerType(declaration.name) !== undefined) { fail(declaration.loc, `redefining built-in type ${declaration.name} is not yet specified`); }
      return declaration;
    });
    const enums = declarations.filter((declaration) => declaration.kind === "enumDeclaration").map((source) => this.enumHeader(source));
    for (const source of declarations.filter((declaration) => declaration.kind === "aliasDeclaration")) { this.aliasHeader(source); }
    for (const name of this.aliases.keys()) { this.aliasType(name); }
    for (const header of enums) { this.completeEnum(header); }
    return { enums: enums.map((header) => header.definition), functions: declarations.filter((declaration) => declaration.kind === "functionDeclaration").map((source) => this.functionHeader(source, this)) };
  }
};
export type Scope = Readonly<InstanceType<typeof Environment>>;
export interface FunctionHeader {
  readonly source: Extract<Declaration, { readonly kind: "functionDeclaration" }>;
  readonly environment: Scope;
  readonly signature: FunctionType;
  readonly binding: Binding;
}
export const bindParameters = (source: Signature, signature: FunctionType, environment: Scope): readonly Binding[] => source.parameters.map((parameter, index) => {
  if (parameter.name === undefined) { return fail(parameter.loc, "unnamed declaration parameters are not yet specified"); }
  const binding: Binding = { kind: "parameter", name: parameter.name, type: signature.parameters[index], loc: parameter.loc };
  environment.bindUnique(binding);
  return binding;
});
