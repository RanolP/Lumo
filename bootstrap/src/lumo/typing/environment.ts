import type { CapabilityDefinition, CapabilityType, EnumDefinition, FunctionType, ImplDefinition, Type, TypeParameter, VariantDefinition } from "#src/lumo/typing/types.ts";
import type { Declaration, Module, Signature, Type as SyntaxType, VariantFields } from "#src/lumo/syntax.ts";
import type { FunctionHeader, InvariantHeader } from "#src/lumo/typing/signature-syntax.ts";
import { associatedProjection, hiddenParameters } from "#src/lumo/typing/associated.ts";
import { builtinType, fail, substitute, valueTypeArgument, withSupers } from "#src/lumo/typing/types.ts";
import { capabilityProjection, fnAttributes, parameterNames, unbounded, uniqueName, validateFields } from "#src/lumo/typing/signature-syntax.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import type { Fill } from "#src/lumo/typing/associated.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { OperationHeader } from "#src/lumo/typing/caps.ts";
import { declareCaps } from "#src/lumo/typing/caps.ts";
import { discriminants } from "#src/lumo/typing/discriminants.ts";
import { implHeaders } from "#src/lumo/typing/impls.ts";
import { typeImplHeaders } from "#src/lumo/typing/type-impls.ts";

interface EnumHeader {
  readonly source: Extract<Declaration, { readonly kind: "enumDeclaration" }>;
  readonly environment: Scope;
  readonly definition: EnumDefinition;
  readonly addVariant: (variant: VariantDefinition) => void;
}

export const Environment = class EnvironmentScope {
  public readonly enums: Readonly<Map<string, EnumDefinition>>;
  public readonly capabilities: Readonly<Map<string, CapabilityDefinition>>;
  public readonly functions: Readonly<Map<string, Binding>>;
  // The module's impls by the LTIR name of the function that builds each.
  public readonly impls: Readonly<Map<string, ImplDefinition>>;
  public readonly types: Readonly<Map<string, TypeParameter>> = new Map();
  public readonly aliases: Readonly<Map<string, { readonly source: Extract<Declaration, { readonly kind: "aliasDeclaration" }>; readonly environment: Scope; readonly parameters: readonly TypeParameter[] }>>;
  public readonly resolvedAliases: Readonly<Map<string, Type>>;
  public readonly expanding: Readonly<Set<string>>;
  // Imported modules by the name the source uses for them: the last segment of the path or its `as` name.
  public readonly imports: Readonly<Map<string, Readonly<EnvironmentScope>>>;
  // The resolver returns the top-level scope of the module an import names. The prelude is core's top-level scope, whose
  // Types every module sees without an import; the module's own declarations shadow them.
  // A linked program's modules, every one's headers declared before any body is checked, so each module finds the same
  // Unnamed impls whatever it imports; without them, a module finds those of the modules it reaches through imports.
  public readonly options: { readonly naming?: Naming; readonly resolveImport?: (moduleName: string, loc: Loc) => Readonly<EnvironmentScope>; readonly prelude?: Readonly<EnvironmentScope>; readonly linked?: () => Iterable<Readonly<EnvironmentScope>> };
  private readonly locals: Readonly<Map<string, Binding>> = new Map();
  // The cap instances this scope's bounds and effects give, which projections such as `L.Output` read.
  private readonly instances: CapabilityType[] = [];
  private readonly parent: Readonly<EnvironmentScope> | undefined;
  // The module's top-level scope, and the type `Self` names in a type impl.
  private self: Type | undefined = undefined;
  private sealed = false;
  public constructor(parent?: Readonly<EnvironmentScope>, options: EnvironmentScope["options"] = {}) {
    this.parent = parent;
    this.options = parent?.options ?? options;
    this.imports = parent?.imports ?? new Map<string, Readonly<EnvironmentScope>>();
    this.aliases = parent?.aliases ?? new Map();
    this.resolvedAliases = parent?.resolvedAliases ?? new Map();
    this.expanding = parent?.expanding ?? new Set();
    this.enums = parent?.enums ?? new Map<string, EnumDefinition>();
    this.capabilities = parent?.capabilities ?? new Map<string, CapabilityDefinition>();
    this.functions = parent?.functions ?? new Map<string, Binding>();
    this.impls = parent?.impls ?? new Map<string, ImplDefinition>();
  }
  public local(name: string): Binding | undefined { return this.locals.get(name) ?? (this.sealed ? undefined : this.parent?.local(name)) ?? this.functions.get(name); }
  // This scope as it is now: a name bound in it or around it later is not seen.
  public snapshot(): EnvironmentScope { const copy = new EnvironmentScope(this); for (const [name, binding] of this.visible()) { copy.locals.set(name, binding); } copy.sealed = true; return copy; }
  public visible(): ReadonlyMap<string, Binding> { return this.sealed ? this.locals : new Map([...this.parent?.visible() ?? [], ...this.locals]); }
  public imported(name: string): Readonly<EnvironmentScope> | undefined { return this.local(name) === undefined && this.typeParameter(name) === undefined ? this.imports.get(name) : undefined; }
  // A type another module refers to by name, with its arguments already resolved in that module's scope.
  public exportedType(name: string, args: readonly Type[], loc: Loc): Type {
    if (this.aliases.has(name)) { return this.exportedAlias(name, args, loc); }
    const definition = this.enums.get(name);
    if (definition === undefined) { return fail(loc, `unknown type ${name}`); }
    if (args.length !== definition.typeParameters.length) { fail(loc, `wrong type arity for ${name}`); }
    return { kind: "enum", definition, arguments: args };
  }
  private exportedAlias(name: string, args: readonly Type[], loc: Loc): Type {
    const parameters = this.aliases.get(name)?.parameters ?? [];
    if (args.length !== parameters.length) { return fail(loc, `wrong type arity for ${name}`); }
    return substitute(this.aliasType(name), new Map(parameters.map((parameter, index) => [parameter, args[index]])));
  }
  private projection(source: Extract<SyntaxType, { readonly kind: "projectionType" }>, environment: Scope): Type {
    const module = source.base.kind === "nameType" && source.base.arguments.length === 0 && this.aliases.get(source.base.name) === undefined && environment.enums.get(source.base.name) === undefined ? environment.imported(source.base.name) : undefined;
    if (module === undefined) { return associatedProjection(source, environment, (type) => this.resolveType(type, environment)); }
    return module.exportedType(source.member, source.arguments.map((argument) => valueTypeArgument(this.resolveType(argument, environment), argument.loc)), source.loc);
  }
  public givens(): readonly CapabilityType[] { return [...this.instances, ...this.parent?.givens() ?? []]; }
  public bindInstance(instance: Type): void { if (instance.kind === "capability") { this.instances.push(instance); } }
  public typeParameter(name: string): TypeParameter | undefined { return this.types.get(name) ?? this.parent?.typeParameter(name); }
  public get root(): Readonly<EnvironmentScope> { return this.parent?.root ?? this; }
  public selfType(): Type | undefined { return this.self ?? this.parent?.selfType(); }
  public bindSelf(type: Type): void { this.self = type; }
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
    const simple = environment.typeParameter(source.name) ?? builtinType(source.name, environment.inCore()) ?? (source.name === "Self" ? environment.selfType() : undefined);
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
      // A signature's result is the only place `!` is written; resolveSignature reads it there.
      case "arrayType": case "neverType": { return fail(source.loc, source.kind === "neverType" ? "! is written only as a result type" : "arrays not yet supported in elaboration"); }
      case "projectionType": { return this.projection(source, environment); }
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
  // Bounds and effects come first, so that parameter and result types may project their associated types.
  public resolveSignature(source: Signature, environment: Scope): FunctionType {
    const declared = source.typeParameters.map((parameter) => environment.bindType(parameter.name, parameter.loc));
    parameterNames(source);
    const { effects, hidden } = this.signatureEffects(source, environment, declared);
    const parameters = source.parameters.map((parameter) => this.resolveType(parameter.type, environment));
    const result: Type = source.result.kind === "neverType" ? { kind: "never" } : this.resolveType(source.result, environment);
    if (result.kind === "function") { fail(source.result.loc, "returning a computation requires box"); }
    const modes = source.parameters.some((parameter) => parameter.mode !== "value") ? { modes: source.parameters.map((parameter) => parameter.mode) } : {};
    return { kind: "function", typeParameters: [...declared, ...hidden], parameters, effects, result, ...modes };
  }
  // `T: PartialEq` is the effect `PartialEq[T]`: a bound is a cap whose Self is the parameter. Each instance brings its supers.
  private signatureEffects(source: Signature, environment: Scope, declared: readonly TypeParameter[]): { readonly effects: readonly Type[]; readonly hidden: readonly TypeParameter[] } {
    const { fill, hidden } = hiddenParameters(source.loc);
    const bounds = source.typeParameters.flatMap((parameter, index) => parameter.bounds.map((bound) => this.resolveEffect(bound, environment, { self: declared[index], fill })));
    const effects = withSupers([...bounds, ...source.effects.map((effect) => this.resolveEffect(effect, environment, { fill }))]);
    for (const effect of effects) { environment.bindInstance(effect); }
    return { effects, hidden };
  }
  // An effect names a cap instance, `{Clock}`, `{util.Clock}` or `{PartialEq[T]}`; any other effect is read as a type, which
  // Lowering rejects. A bound gives the instance its Self, so `T: PartialEq` is `PartialEq[T]`.
  // An impl and a with name the instance they implement, an implicit cap's too, which is how a program handles AllocError.
  public resolveEffect(source: SyntaxType, environment: Scope, { self, fill, implemented = false }: { readonly self?: Type; readonly fill?: Fill; readonly implemented?: boolean } = {}): Type {
    const definition = source.kind === "nameType" && environment.typeParameter(source.name) === undefined ? this.capabilities.get(source.name) ?? (implemented ? this.implementedImplicit(source.name) : undefined) : capabilityProjection(source, environment);
    if (definition === undefined) { return self === undefined ? this.resolveType(source, environment) : fail(source.loc, "the name after `:` in a bound or impl must be a cap"); }
    if (definition.implicit && !this.inCore() && !implemented) { return fail(source.loc, `cap ${definition.name} is implicit and is not written in effects`); }
    return { kind: "capability", definition, arguments: this.capabilityArguments(source, definition, { environment, self, fill }) };
  }
  // An instance may leave its associated types unwritten; `fill` gives them.
  private capabilityArguments(source: SyntaxType, definition: CapabilityDefinition, { environment, self, fill }: { readonly environment: Scope; readonly self: Type | undefined; readonly fill: Fill | undefined }): readonly Type[] {
    if (self !== undefined && definition.typeParameters[0]?.name !== "Self") { return fail(source.loc, `cap ${definition.name} has no Self, so it cannot be a bound`); }
    const written = source.kind === "nameType" || source.kind === "projectionType" ? source.arguments.map((argument) => valueTypeArgument(this.resolveType(argument, environment), argument.loc)) : [];
    const given = self === undefined ? written : [self, ...written];
    const args = fill !== undefined && given.length === definition.typeParameters.length - definition.associated.length ? [...given, ...definition.associated.map(fill)] : given;
    if (args.length !== definition.typeParameters.length) { return fail(source.loc, `cap ${definition.name} takes ${definition.typeParameters.length} type argument(s), got ${args.length}`); }
    return args;
  }
  // Core's implicit caps that a program may implement, AllocError among them; Abort is lowering's own.
  public implementedImplicit(name: string): CapabilityDefinition | undefined {
    const definition = this.options.prelude?.capabilities.get(name);
    return definition?.implicit === true && name !== "AbortWith" ? definition : undefined;
  }
  // Core and its submodules, such as core.io.
  public inCore(): boolean { const module = this.options.naming?.module; return module === "core" || module?.startsWith("core.") === true; }
  private fieldsOf(source: VariantFields, environment: Scope): VariantDefinition["fields"] {
    switch (source.kind) {
      case "unitFields": { return []; }
      case "positionalFields": { return source.fields.map((field) => ({ name: undefined, priv: field.priv, type: this.resolveType(field.type, environment), loc: field.loc })); }
      case "namedFields": { return source.fields.map((field) => ({ name: field.name, priv: field.priv, type: this.resolveType(field.type, environment), loc: field.loc })); }
      default: { const exhaustive: never = source; return exhaustive; }
    }
  }
  private completeEnum(header: Readonly<EnumHeader>): void {
    const variantNames = new Set<string>();
    const values = discriminants(header.source.name, header.source.variants);
    const written = header.source.variants.some((variant) => variant.discriminant !== undefined);
    for (const [index, variant] of header.source.variants.entries()) {
      uniqueName(variantNames, variant, "variant");
      const fields = this.fieldsOf(variant.fields, header.environment);
      validateFields(fields);
      const discriminant = values.at(index);
      header.addVariant({ name: variant.name, loc: variant.loc, style: variant.fields.kind, fields, ...discriminant === undefined ? {} : { discriminant, ...written ? {} : { implicit: true as const } } });
    }
  }
  // The prelude's types come first, so the module's own enums shadow them.
  private enumHeaders(declarations: readonly Declaration[]): readonly EnumHeader[] {
    for (const [name, definition] of this.options.prelude?.enums ?? []) { this.enums.set(name, definition); }
    return declarations.filter((declaration) => declaration.kind === "enumDeclaration").map((source) => this.enumHeader(source));
  }
  private enumHeader(source: EnumHeader["source"]): EnumHeader {
    unbounded(source.typeParameters);
    const scope = new Environment(this);
    const typeParameters = source.typeParameters.map((parameter) => scope.bindType(parameter.name, parameter.loc));
    const variants: VariantDefinition[] = [];
    const { naming } = this.options;
    const definition: EnumDefinition = { name: source.name, loc: source.loc, typeParameters, variants, ...naming === undefined ? {} : { module: naming.module, package: naming.package, global: naming.global(source.name) } };
    this.enums.set(source.name, definition);
    return { source, environment: scope, definition, addVariant: (variant: VariantDefinition): void => { variants.push(variant); } };
  }
  private aliasHeader(source: Extract<Declaration, { readonly kind: "aliasDeclaration" }>): void {
    unbounded(source.typeParameters);
    const environment = new Environment(this);
    const parameters = source.typeParameters.map((parameter) => environment.bindType(parameter.name, parameter.loc));
    this.aliases.set(source.name, { source, environment, parameters });
  }
  private functionHeader(source: FunctionHeader["source"], environment: Scope): FunctionHeader {
    const inline = fnAttributes(source);
    const scope = new Environment(environment);
    const signature = this.resolveSignature(source, scope);
    // A function binding's name is its LTIR name; the scope still finds it by its source name.
    const binding: Binding = { kind: "function", name: this.options.naming?.global(source.name) ?? source.name, type: signature, loc: source.loc };
    environment.functions.set(source.name, binding);
    return { source, environment: scope, signature, binding, ...inline === undefined ? {} : { inline } };
  }
  private bindImport(declaration: Extract<Declaration, { readonly kind: "importDeclaration" }>, names: Readonly<Set<string>>): readonly [] {
    const name = declaration.alias ?? declaration.path.at(-1) ?? "";
    uniqueName(names, { name, loc: declaration.loc }, "top-level name");
    const { resolveImport } = this.options;
    if (resolveImport === undefined) { return fail(declaration.loc, "imports need a package; build it with vesta"); }
    this.imports.set(name, resolveImport(declaration.path.join("."), declaration.loc));
    return [];
  }
  public module(module: Module): { readonly enums: readonly EnumDefinition[]; readonly capabilities: readonly CapabilityDefinition[]; readonly functions: readonly FunctionHeader[]; readonly operations: readonly OperationHeader[]; readonly invariants: readonly InvariantHeader[] } {
    const names = new Set<string>();
    const declarations = module.declarations.flatMap((declaration) => {
      if (declaration.kind === "importDeclaration") { return this.bindImport(declaration, names); }
      // A named impl a type impl holds is named in that type, `Option.capture`, not at the top level.
      if (declaration.name !== undefined && !(declaration.kind === "implDeclaration" && declaration.owner !== undefined)) { uniqueName(names, { name: declaration.name, loc: declaration.loc }, "top-level name"); }
      if (builtinType(declaration.name ?? "") !== undefined) { fail(declaration.loc, `redefining built-in type ${declaration.name} is not yet specified`); }
      return [declaration];
    });
    const { enums, invariants } = this.typeDeclarations(declarations);
    const { capabilities, operations } = declareCaps(this, declarations, (parent) => new Environment(parent));
    const functions = declarations.filter((declaration) => declaration.kind === "functionDeclaration").map((source) => this.functionHeader(source, this));
    const typeImpls = typeImplHeaders(declarations.filter((declaration) => declaration.kind === "typeImplDeclaration"), { scope: this, names, child: (parent) => new Environment(parent), own: enums });
    return { enums, capabilities, functions: [...functions, ...this.implementations(declarations, names), ...typeImpls], operations, invariants };
  }
  private typeDeclarations(declarations: readonly Declaration[]): { readonly enums: readonly EnumDefinition[]; readonly invariants: readonly InvariantHeader[] } {
    const enums = this.enumHeaders(declarations);
    for (const source of declarations.filter((declaration) => declaration.kind === "aliasDeclaration")) { this.aliasHeader(source); }
    for (const name of this.aliases.keys()) { this.aliasType(name); }
    for (const header of enums) { this.completeEnum(header); }
    const invariants = enums.flatMap(({ source, environment, definition }) => source.where === undefined ? [] : [{ definition, environment, condition: source.where }]);
    return { enums: enums.map((header) => header.definition), invariants };
  }
  // Each impl's methods are functions of the module; the impl itself is recorded for callers to resolve.
  private implementations(declarations: readonly Declaration[], names: Readonly<Set<string>>): readonly FunctionHeader[] {
    const impls = implHeaders(declarations.filter((declaration) => declaration.kind === "implDeclaration"), { scope: this, names, child: (parent) => new Environment(parent) });
    for (const impl of impls) { this.impls.set(impl.definition.global, impl.definition); }
    return impls.flatMap((impl) => impl.methods);
  }
};
export type Scope = Readonly<InstanceType<typeof Environment>>;
export type DeclaredHeaders = ReturnType<Scope["module"]>;
// Declares a module's types, caps, function signatures and impl headers in a new top-level scope, before its bodies are
// Checked, so a linker can declare every module of a program before it checks any.
export const declareModule = (module: Module, options: Scope["options"]): { readonly scope: Scope; readonly headers: DeclaredHeaders } => {
  const scope = new Environment(undefined, options);
  return { scope, headers: scope.module(module) };
};
// How a module names its declarations in LTIR, so that several modules can be linked into one program.
// A named module's name, its package's, and the LTIR name of each of its declarations.
export interface Naming { readonly module: string; readonly package: string; readonly global: (name: string, written?: string) => string }
export type ImportResolver = (moduleName: string, loc: Loc) => Scope;
