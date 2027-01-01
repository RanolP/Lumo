import type { CapabilityDefinition, EnumDefinition, FunctionType, ImplDefinition, Type, TypeInference, TypeParameter, VariantDefinition } from "#src/lumo/typing/types.ts";
import type { Head, Method } from "#src/lumo/typing/type-impls.ts";
import type { Expression as SourceExpression, Statement as SourceStatement, Type as SyntaxType, TypeArgument } from "#src/lumo/syntax.ts";
import { bug, builtinType, fail, typeName } from "#src/lumo/typing/types.ts";
import { declaredMembers, extensionMethods, headOf, typeMethod } from "#src/lumo/typing/type-impls.ts";
import { inPackages, instancePackages, reachableImpls } from "#src/lumo/typing/impl-packages.ts";
import { isStruct, namedFields, requireVisible } from "#src/lumo/typing/exhaustiveness.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { withSupers } from "#src/lumo/typing/supers.ts";

type Dotted = Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" | "recordConstruction" }>;
type Operation = CapabilityDefinition["operations"][number];
// What UFCS calls: a cap operation, or a fn of a type impl or an ext impl.
type Target = { readonly kind: "operation"; readonly capability: CapabilityDefinition; readonly operation: Operation } | { readonly kind: "function"; readonly binding: Binding; readonly path: string };
interface Lookup {
  readonly environment: Scope;
  readonly effects: readonly Type[];
  readonly inference: Readonly<InstanceType<typeof TypeInference>>;
  readonly loc: Loc;
}

// The enum a construction names: `Color` in this module, or `util.Color` in an imported one.
const enumOf = (receiver: SourceExpression, environment: Scope): EnumDefinition | undefined => {
  if (receiver.kind === "identifier") { return environment.local(receiver.name) === undefined && environment.typeParameter(receiver.name) === undefined ? environment.enums.get(receiver.name) : undefined; }
  return receiver.kind === "dottedAccess" && receiver.receiver.kind === "identifier" ? environment.imported(receiver.receiver.name)?.enums.get(receiver.member) : undefined;
};
// The cap an operation names: `Clock` in this module, or `util.Clock` in an imported one.
const capabilityOf = (receiver: SourceExpression, environment: Scope): CapabilityDefinition | undefined => {
  if (receiver.kind === "identifier") { return environment.local(receiver.name) === undefined && environment.typeParameter(receiver.name) === undefined ? environment.capabilities.get(receiver.name) : undefined; }
  return receiver.kind === "dottedAccess" && receiver.receiver.kind === "identifier" ? environment.imported(receiver.receiver.name)?.capabilities.get(receiver.member) : undefined;
};
// The modules a module reaches through imports, without itself.
const reachable = (root: Scope, visible: Readonly<Set<Scope>>): readonly Scope[] => {
  const seen = new Set<Scope>([root]);
  const visit = (module: Scope): void => {
    if (seen.has(module)) { return; }
    seen.add(module);
    for (const next of module.imports.values()) { visit(next); }
  };
  for (const module of visible) { visit(module); }
  return [...seen].filter((module) => module !== root);
};
// Every function of the modules a module imports, by the binding the module refers to it with, and the methods of the
// Impls it may find: those of every module it reaches, since an unnamed impl is found by its packages, not by imports.
const implMethods = (module: Scope): readonly Binding[] => [...module.impls.values()].flatMap((impl) => impl.methods.map((method) => method.binding));
const importedFunctions = (root: Scope): readonly Binding[] => {
  const bindings = new Set<Binding>();
  const visible = new Set([...root.imports.values(), ...root.options.prelude === undefined ? [] : [root.options.prelude]]);
  for (const module of visible) { for (const binding of module.functions.values()) { bindings.add(binding); } }
  // A type impl's fns are called without an import, so those of every module the module reaches are included.
  for (const module of reachable(root, visible)) { for (const binding of [...implMethods(module), ...declaredMembers(module)]) { bindings.add(binding); } }
  return [...bindings];
};
// The function a callee holds, unboxed.
const callable = (type: Type, loc: Loc): FunctionType => {
  const unboxed = type.kind === "box" ? type.type : type;
  if (unboxed.kind !== "function") { return fail(loc, `cannot call ${typeName(unboxed)}`); }
  return unboxed;
};
// A call's type arguments (lumo.typ, 타입 인자): `s.next[u8]()`.
interface Typed { readonly typeArguments?: readonly TypeArgument[] | undefined }
// The parameters a fn's own `[…]` writes, with the types the call gives them, from the first on; `_` and those left out are inferred.
const writtenTypes = (sources: readonly TypeArgument[], signature: FunctionType, environment: Scope): readonly (readonly [TypeParameter, Type, Loc])[] => {
  const own = signature.written ?? [];
  if (sources.length > own.length) {
    const hint = signature.typeParameters.length === 0 ? "" : "; those of its type come from the place, as in let v: Vec[i32] = Vec.new()";
    return fail(sources[own.length].loc, own.length === 0 ? `the fn called writes no type parameters of its own, so it takes no type arguments${hint}` : `the fn called takes ${own.length} type argument(s): ${own.map((parameter) => parameter.name).join(", ")}`);
  }
  return sources.flatMap((source, index) => source.kind === "inferred" ? [] : [[own[index], environment.resolveType(source, environment), source.loc] as const]);
};
// The signature a callee of this type has, and the types this call gives its type parameters.
const called = (type: Type, { typeArguments = [], loc }: Typed & { readonly loc: Loc }, { inference, environment }: Pick<Lookup, "inference" | "environment">): { readonly signature: FunctionType; readonly replacements: ReadonlyMap<TypeParameter, Type> } => {
  if (typeArguments.length > 0 && type.kind !== "function" && type.kind !== "box") { fail(typeArguments[0].loc, `[…] before a call's ( holds type arguments, and ${typeName(type)} is no fn; to call an element write (v[i])(x)`); }
  const signature = callable(type, loc);
  const replacements = inference.instantiate(signature.typeParameters, loc);
  for (const [parameter, given, at] of writtenTypes(typeArguments, signature, environment)) { inference.unify(replacements.get(parameter) ?? parameter, given, at); }
  return { signature, replacements };
};
// An operation and a variant write no type parameters of their own.
const withoutTypes = <Source extends object>(source: Source & Typed, what: string): Source => {
  const first = source.typeArguments?.at(0);
  return first === undefined ? source : fail(first.loc, `${what}, which takes no type arguments; name its type before the dot, as in Release.of(), or give the place a type`);
};
// The field values a construction gives, in its variant's field form. Every field is given, so a variant with a priv field
// Is built only in its enum's module.
const constructionValues = (source: Dotted, { definition, variant }: { readonly definition: EnumDefinition; readonly variant: VariantDefinition }, environment: Scope): readonly SourceExpression[] => {
  requireVisible({ definition, variant, indices: variant.fields.map((_field, index) => index) }, environment, (field, module) => ({ loc: source.loc, message: `${definition.name === variant.name ? definition.name : `${definition.name}.${variant.name}`} is built only in module ${module}, since its ${field} is priv` }));
  if (variant.style === "unitFields" && source.kind !== "dottedAccess") { return fail(source.loc, "a variant without fields is written without () or {}"); }
  switch (source.kind) {
    case "dottedAccess": { return variant.style === "unitFields" ? [] : fail(source.loc, "wrong field form for variant"); }
    case "dottedCall": { return variant.style === "positionalFields" ? source.arguments : fail(source.loc, "wrong field form for variant"); }
    case "recordConstruction": { return variant.style === "namedFields" ? namedFields(source.fields, variant, { loc: source.loc }).map((field) => field.value) : fail(source.loc, "wrong field form for variant"); }
    default: { const exhaustive: never = source; return exhaustive; }
  }
};
// `a.f(…)` is UFCS when `a` is a value: a local name or any expression other than a module, enum, or cap path.
const isValue = (receiver: SourceExpression, environment: Scope): boolean => {
  if (receiver.kind === "identifier") { return environment.local(receiver.name) !== undefined; }
  return receiver.kind !== "dottedAccess" || receiver.receiver.kind !== "identifier" || environment.imported(receiver.receiver.name) === undefined;
};

// `x`, `t.0` and `m.conn` name places, which automut passes as `mut`; any other receiver is passed as a temporary.
const isPlace = (receiver: SourceExpression, environment: Scope): boolean => {
  if (receiver.kind === "identifier") { return ![undefined, "function"].includes(environment.local(receiver.name)?.kind); }
  return (receiver.kind === "position" || receiver.kind === "dottedAccess") && isPlace(receiver.receiver, environment);
};

// Whether an impl's Self can be the receiver's type: an impl type parameter takes any type, and a type constructor matches its own.
const headMatches = ({ pattern, free }: { readonly pattern: Type; readonly free: readonly TypeParameter[] }, target: Type, inference: Lookup["inference"]): boolean => {
  if (pattern.kind === "parameter" && free.includes(pattern)) { return true; }
  if (pattern.kind === "enum") { return target.kind === "enum" && target.definition === pattern.definition; }
  if (pattern.kind === "tuple") { return target.kind === "tuple" && target.elements.length === pattern.elements.length; }
  return inference.equal(pattern, target);
};

// An instance is found as requirements are met: from the enclosing function's bounds, else from a visible unnamed impl.
const hasInstance = (capability: CapabilityDefinition, receiver: Type, { environment, effects, inference }: Lookup): boolean => {
  const bound = withSupers(effects).some((effect) => effect.kind === "capability" && effect.definition === capability && effect.arguments.length > 0 && inference.equal(effect.arguments[0], receiver));
  // The cap's other arguments are not known here, so their packages may hold the impl too.
  const packages = capability.typeParameters.length - capability.associated.length > 1 ? undefined : instancePackages(capability, [receiver], (part) => { const resolved = inference.resolve(part); return resolved.kind === "parameter" && !inference.settled(resolved); });
  return bound || reachableImpls(environment).some((impl: Readonly<ImplDefinition>) => impl.name === undefined && impl.instance.definition === capability && impl.instance.arguments.length > 0 && inPackages(impl, packages) && headMatches({ pattern: impl.instance.arguments[0], free: impl.typeParameters }, receiver, inference));
};

// The caps a module sees: its own, core's, and those of the modules it imports directly.
const visibleCaps = (environment: Scope): readonly CapabilityDefinition[] => {
  const modules = new Set([environment, ...environment.imports.values(), ...environment.options.prelude === undefined ? [] : [environment.options.prelude]]);
  const caps = new Set<CapabilityDefinition>();
  for (const module of modules) { for (const capability of module.capabilities.values()) { caps.add(capability); } }
  return [...caps];
};

// UFCS finds an operation by the cap that declares it, not by those that take it from a super.
const declaredOperation = (capability: CapabilityDefinition, name: string): Operation | undefined => capability.operations.find((candidate) => candidate.name === name && candidate.inherited !== true);
// The second layer: an operation `name` whose first parameter is Self, of a visible cap that has an instance for the receiver.
const operations = (name: string, receiver: Type, lookup: Lookup): readonly Target[] => visibleCaps(lookup.environment).flatMap((capability): readonly Target[] => {
  const operation = declaredOperation(capability, name);
  const self = capability.typeParameters.at(0);
  if (operation === undefined || capability.implicit || self?.name !== "Self" || operation.signature.parameters.at(0) !== self) { return []; }
  return hasInstance(capability, receiver, lookup) ? [{ kind: "operation", capability, operation }] : [];
});

// The cap operation an arithmetic operator performs: core's, even where a module declares a cap of the same name.
const arithmeticOperations = { "+": ["Add", "add"], "-": ["Sub", "sub"], "*": ["Mul", "mul"], "/": ["Div", "div"], "%": ["Rem", "rem"] } as const;
// An operation of core's cap, which core's prelude holds; within core it is core's own.
const coreTarget = ([name, member]: readonly [string, string], environment: Scope, loc: Loc): Extract<Target, { readonly kind: "operation" }> => {
  const capability = environment.options.prelude?.capabilities.get(name) ?? environment.capabilities.get(name) ?? bug(loc, `core has no ${name}`);
  const operation = capability.operations.find((candidate) => candidate.name === member) ?? bug(loc, `core has no ${name}.${member}`);
  return { kind: "operation", capability, operation };
};

// A type impl or ext impl fn is a UFCS candidate when its first parameter is Self.
const asTarget = (method: Method): readonly Target[] => method.receiver ? [{ kind: "function", binding: method.binding, path: method.path }] : [];
// The three layers, in order: the type's own impl, cap operations, and the ext impls of the module and those it imports.
const layers = (name: string, receiver: Type, lookup: Lookup): readonly (readonly Target[])[] => {
  const head = headOf(receiver);
  const own = head === undefined ? undefined : typeMethod(head, name, lookup.environment);
  const extended = head === undefined ? [] : extensionMethods(head, name, [lookup.environment, ...lookup.environment.imports.values()]);
  return [own === undefined ? [] : asTarget(own), operations(name, receiver, lookup), extended.flatMap((method) => asTarget(method))];
};
const describe = (target: Target): string => target.kind === "operation" ? `${target.capability.name}.${target.operation.name}` : target.path;
// The modes a target's parameters take.
const targetModes = (target: Target): FunctionType["modes"] => {
  if (target.kind === "operation") { return target.operation.signature.modes; }
  return target.binding.type.kind === "function" ? target.binding.type.modes : undefined;
};
// The receiver as automut passes it: `mut a` when the first parameter is mut.
const passReceiver = (first: SourceExpression, target: Target): SourceExpression => targetModes(target)?.[0] === "mut" ? { kind: "modeArgument", mode: "mut", place: first, loc: first.loc } : first;

// What `a.name(…)` calls: the layers are searched in order, and the first with a candidate decides.
const ufcsTarget = (name: string, receiver: Type, lookup: Lookup): Target => {
  const resolved = lookup.inference.resolve(receiver);
  if (resolved.kind === "parameter" && !lookup.inference.settled(resolved)) { return fail(lookup.loc, `the receiver's type must be known to call .${name}(); annotate it`); }
  const found = layers(name, resolved, lookup).find((layer) => layer.length > 0) ?? [];
  if (found.length > 1) { return fail(lookup.loc, `.${name}() on ${typeName(resolved)} could be ${found.map((target) => describe(target)).join(" or ")}; call one of them qualified`); }
  const target = found.at(0) ?? fail(lookup.loc, `${typeName(resolved)} has no function ${name}; a free function is not called as a.${name}()`);
  return targetModes(target)?.[0] === "let" ? fail(lookup.loc, `${describe(target)} takes its first parameter as let, so it is not called as a.${name}()`) : target;
};

// The type name a path ends in: `T`, or `T` of `util.T`.
const pathName = (receiver: SourceExpression, environment: Scope): string | undefined => {
  if (receiver.kind === "identifier") { return environment.local(receiver.name) === undefined ? receiver.name : undefined; }
  return receiver.kind === "dottedAccess" && receiver.receiver.kind === "identifier" && environment.imported(receiver.receiver.name) !== undefined ? receiver.member : undefined;
};
// `Color.red`, or a struct an imported module declares, `util.Point { … }`, which is `util.Point.Point { … }`.
const variantFor = (source: Dotted, environment: Scope): { readonly definition: EnumDefinition; readonly variant: VariantDefinition } => {
  const named = enumOf({ kind: "dottedAccess", receiver: source.receiver, member: source.member, loc: source.loc }, environment);
  const definition = enumOf(source.receiver, environment) ?? (isStruct(named) ? named : undefined);
  if (definition === undefined) { return fail(source.loc, "type-associated functions are not yet specified"); }
  const variant = definition.variants.find((candidate) => candidate.name === source.member);
  if (variant === undefined) { return fail(source.loc, `unknown variant ${definition.name}.${source.member}; type-associated functions are not yet specified`); }
  return { definition, variant };
};
// What `T.f(…)` names: a fn, or an operation performed with Self as T.
type Performed = Extract<Target, { readonly kind: "operation" }> & { readonly self: Type };
type Qualified = { readonly kind: "function"; readonly binding: Binding } | Performed;
// The type `T.f(…)` names: at its own parameters to find an instance, and at fresh arguments once an operation is chosen,
// So a type argument is inferred only for a call that performs one.
const headType = (head: Head, lookup: Lookup, fresh: boolean): Type | undefined => {
  if (typeof head === "string") { return builtinType(head, lookup.environment.inCore()); }
  return { kind: "enum", definition: head, arguments: fresh ? [...lookup.inference.instantiate(head.typeParameters, lookup.loc).values()] : head.typeParameters };
};
// The operations `name` of visible caps with an instance for self, as UFCS's second layer finds them, whatever their first
// Parameter: `i64.from(x)` is `<i64 as From>.from(x)`.
const typeOperation = (name: string, self: Type, lookup: Lookup): Performed | undefined => {
  const found = visibleCaps(lookup.environment).flatMap((capability): readonly Performed[] => {
    const operation = declaredOperation(capability, name);
    return operation === undefined || capability.implicit || capability.typeParameters.at(0)?.name !== "Self" || !hasInstance(capability, self, lookup) ? [] : [{ kind: "operation", capability, operation, self }];
  });
  if (found.length > 1) { return fail(lookup.loc, `${typeName(self)}.${name} could be ${found.map((target) => describe(target)).join(" or ")}; call one of them qualified by its cap`); }
  return found.at(0);
};
// The type a qualified call names and the module whose ext impls it sees, unless the type has a variant of the name.
const qualifiedHead = ({ receiver, member }: Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" }>, environment: Scope): { readonly head: Head; readonly module: Scope } | undefined => {
  const module = receiver.kind === "dottedAccess" && receiver.receiver.kind === "identifier" ? environment.imported(receiver.receiver.name) : environment;
  const head: Head | undefined = enumOf(receiver, environment) ?? builtinType(pathName(receiver, environment) ?? "", environment.inCore())?.name;
  if (head === undefined || module === undefined || (typeof head !== "string" && head.variants.some((variant) => variant.name === member))) { return undefined; }
  return { head, module };
};
// `Option.map`, `i64.from` and `util.Option.or_trap` name, in order, a fn of the type's own impl, a cap operation with
// Self as the type, or an ext impl's fn of the module named, or of this module when none is. A variant of the same name
// Is never shadowed, since a type impl fn may not share it.
const qualifiedTarget = (source: Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" }>, lookup: Lookup): Qualified | undefined => {
  const { head, module } = qualifiedHead(source, lookup.environment) ?? {};
  if (head === undefined || module === undefined) { return undefined; }
  const own = typeMethod(head, source.member, lookup.environment)?.binding;
  const self = own === undefined ? headType(head, lookup, false) : undefined;
  const operation = self === undefined ? undefined : typeOperation(source.member, self, lookup);
  if (operation !== undefined) { return source.kind === "dottedAccess" ? fail(source.loc, `operation ${operation.capability.name}.${source.member} is performed by calling it`) : { ...operation, self: headType(head, lookup, true) ?? operation.self }; }
  const binding = own ?? extensionMethods(head, source.member, [module]).at(0)?.binding;
  return binding === undefined ? undefined : { kind: "function", binding };
};

// Element literals (lumo.typ 원소 리터럴): `R#{a, b}` is
// `{ let elements# = <R as FromElements>.with_capacity(2); FromElements.push(mut elements#, a); …; elements# }`, which
// Evaluates the elements left to right, and `R#{x; n}` is `<R as FromElements>.repeat(x, n)`, both of core's cap.
type Elements = Extract<SourceExpression, { readonly kind: "elements" }>;
const elementsName = "elements#";
// Each operation is handed to mark, which performs it with the type the literal builds as Self.
const elementsBlock = (source: Elements, mark: (operation: SourceExpression) => SourceExpression): SourceExpression => {
  const { loc } = source;
  const operation = (member: string, args: readonly SourceExpression[]): SourceExpression => mark({ kind: "coreOperation", capability: "FromElements", member, arguments: args, loc });
  if (source.count !== undefined) { return operation("repeat", [...source.elements, source.count]); }
  const built: SourceExpression = { kind: "identifier", name: elementsName, loc };
  const start: SourceStatement = { kind: "let", pattern: { kind: "variablePattern", name: elementsName, mutable: true, loc }, type: undefined, value: operation("with_capacity", [{ kind: "integer", text: String(source.elements.length), suffix: "", loc }]), loc };
  const pushes = source.elements.map((element): SourceStatement => ({ kind: "expressionStatement", expression: operation("push", [{ kind: "modeArgument", mode: "mut", place: built, loc: element.loc }, element]), loc: element.loc }));
  return { kind: "block", statements: [start, ...pushes], result: built, loc };
};
// `util.Vec[i32]` as a type, from a literal's prefix path and type arguments.
const prefixType = (path: SourceExpression, args: readonly SyntaxType[]): SyntaxType => {
  const { loc } = path;
  if (path.kind === "identifier") { return { kind: "nameType", name: path.name, arguments: args, loc }; }
  if (path.kind === "dottedAccess" && path.receiver.kind === "identifier") { return { kind: "projectionType", base: { kind: "nameType", name: path.receiver.name, arguments: [], loc }, member: path.member, arguments: args, loc }; }
  return fail(loc, "an element literal's prefix is a type, such as Vec or util.Vec");
};
const placeType = (loc: Loc, { inference, expected }: { readonly inference: Lookup["inference"]; readonly expected: Type | undefined }): Type => {
  const place = expected === undefined ? undefined : inference.resolve(expected);
  const known = place !== undefined && (place.kind !== "parameter" || inference.settled(place));
  return known ? place : fail(loc, "a #{…} with neither a prefix nor a type from its place is an array [T; n], which is not yet supported; write Vec#{…}");
};
// The type a literal builds: its prefix's, whose left-out type arguments are inferred, else the type of its place. With
// Neither it is an array [T; n], which elaboration does not build yet.
const elementsType = (source: Elements, scene: { readonly environment: Scope; readonly inference: Lookup["inference"]; readonly expected: Type | undefined }): Type => {
  const { environment, inference } = scene;
  const { prefix } = source;
  if (prefix === undefined) { return placeType(source.loc, scene); }
  const definition = prefix.arguments === undefined ? enumOf(prefix.path, environment) : undefined;
  if (definition === undefined) { return environment.resolveType(prefixType(prefix.path, prefix.arguments ?? []), environment); }
  return { kind: "enum", definition, arguments: [...inference.instantiate(definition.typeParameters, source.loc).values()] };
};

export { arithmeticOperations, capabilityOf, coreTarget, elementsBlock, elementsType, enumOf, importedFunctions, passReceiver, qualifiedTarget, callable, called, constructionValues, isPlace, isValue, ufcsTarget, variantFor, withoutTypes };
export type { Dotted };
