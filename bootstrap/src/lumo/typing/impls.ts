import type { CapabilityDefinition, FunctionType, ImplDefinition, Type, TypeParameter } from "#src/lumo/typing/types.ts";
import type { Declaration, MethodDeclaration, Type as SyntaxType } from "#src/lumo/syntax.ts";
import { TypeInference, fail, substitute, typeName, withSupers } from "#src/lumo/typing/types.ts";
import { capabilityProjection, methodAttributes, uniqueName } from "#src/lumo/typing/signature-syntax.ts";
import type { Fill } from "#src/lumo/typing/associated.ts";
import type { FunctionHeader } from "#src/lumo/typing/signature-syntax.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { hiddenParameters } from "#src/lumo/typing/associated.ts";
import { orphanReason } from "#src/lumo/typing/impl-packages.ts";

type ImplSource = Extract<Declaration, { readonly kind: "implDeclaration" }>;
type Instance = ImplDefinition["instance"];
interface ImplScope {
  readonly scope: Scope;
  readonly names: Readonly<Set<string>>;
  readonly child: (parent: Scope) => Scope;
}
interface MethodScope extends ImplScope {
  readonly environment: Scope;
  readonly index: number;
  readonly instance: Instance;
  readonly typeParameters: readonly TypeParameter[];
  readonly requirements: readonly Type[];
  readonly abort: Type | undefined;
  readonly implName: string | undefined;
}
interface ImplHeader { readonly definition: ImplDefinition; readonly methods: readonly FunctionHeader[] }

// The name a module's k-th impl and its methods take; the module's own names may not use them.
const hiddenName = (index: number, operation?: string): string => operation === undefined ? `_I${index}` : `_I${index}_${operation}`;

// The operation's signature with the cap's type parameters taken from the impl's instance.
const expectedSignature = (instance: Instance, name: string): FunctionType | undefined => {
  const { definition } = instance;
  const operation = definition.operations.find((candidate) => candidate.name === name);
  if (operation === undefined) { return undefined; }
  const replacements = new Map(definition.typeParameters.map((parameter, index) => [parameter, instance.arguments[index]]));
  const expected = substitute(operation.signature, replacements);
  return expected.kind === "function" ? expected : undefined;
};
// A method marks the same parameters mut and let as its operation.
const checkModes = (method: Readonly<MethodDeclaration>, signature: Readonly<FunctionType>, expected: Readonly<FunctionType>): void => {
  if ((signature.modes ?? []).join(",") !== (expected.modes ?? []).join(",")) { fail(method.loc, `fn ${method.name} marks its parameters mut and let unlike its operation`); }
};
// A method is fn! only when its operation is; a method written fn for an fn! operation does not abort, and its clause is fn.
const operationAborts = (method: Readonly<MethodDeclaration>, instance: Instance): boolean => instance.definition.operations.some((operation) => operation.name === method.name && operation.aborts);
const checkAborts = (method: Readonly<MethodDeclaration>, instance: Instance): void => {
  if (method.aborts && !operationAborts(method, instance)) { fail(method.loc, `fn ${method.name} is written fn, as its operation is`); }
};
// Why a method written fn cannot abort: its operation is not fn!, or it is written fn though its operation is.
const fnRefusal = (method: Readonly<MethodDeclaration>, instance: Instance): string => operationAborts(method, instance) ? `fn ${method.name} is written fn, not fn!` : `operation ${method.name} is not fn!`;
// A method takes its operation's parameters and returns its result.
const checkSignature = (method: Readonly<MethodDeclaration>, signature: Readonly<FunctionType>, instance: Instance): void => {
  const expected = expectedSignature(instance, method.name);
  if (expected === undefined) { return; }
  const types = new TypeInference();
  const parameters = signature.parameters.length === expected.parameters.length && signature.parameters.every((type, index) => types.equal(type, expected.parameters[index]));
  if (!parameters || !types.equal(signature.result, expected.result)) { fail(method.loc, `fn ${method.name} does not match its operation's signature`); }
  checkModes(method, signature, expected);
  checkAborts(method, instance);
};
const checkOperations = (source: Readonly<ImplSource>, definition: Readonly<CapabilityDefinition>): void => {
  const missing = definition.operations.find((operation) => !source.methods.some((method) => method.name === operation.name));
  if (missing !== undefined) { fail(source.loc, `impl lacks fn ${missing.name} of ${definition.name}`); }
  const extra = source.methods.find((method) => !definition.operations.some((operation) => operation.name === method.name));
  if (extra !== undefined) { fail(extra.loc, `${definition.name} has no operation ${extra.name}`); }
};

// A fn! method aborts with the impl's abort type, which only an impl whose header ends in abort R has; any other method's
// Abort is refused with the reason.
const methodAbort = (method: Readonly<MethodDeclaration>, context: Readonly<Pick<MethodScope, "abort" | "implName" | "instance">>): Pick<FunctionHeader, "abort" | "abortRefused"> => {
  const refused = method.aborts ? `impl ${context.implName ?? "without a name"} does not end its header in abort R` : fnRefusal(method, context.instance);
  return method.aborts && context.abort !== undefined ? { abort: context.abort } : { abortRefused: refused };
};
// A method is a function of the impl's type parameters that requires the impl's bounds and nothing else.
const methodHeader = (method: Readonly<MethodDeclaration>, context: Readonly<MethodScope>): FunctionHeader => {
  if (method.typeParameters.length > 0 || method.effects.length > 0) { return fail(method.loc, "an impl's fn takes no type parameters or effects; write bounds on the impl"); }
  const inline = methodAttributes(method);
  const name = hiddenName(context.index, method.name);
  uniqueName(context.names, { name, loc: method.loc }, "top-level name");
  const environment = context.child(context.environment);
  // The operation's own effects, at the instance's arguments, are the method's too: the performer meets them.
  const signature: FunctionType = { ...context.scope.resolveSignature(method, environment), typeParameters: context.typeParameters, effects: [...context.requirements, ...expectedSignature(context.instance, method.name)?.effects.slice(1) ?? []] };
  checkSignature(method, signature, context.instance);
  const binding = { kind: "function", name: context.scope.options.naming?.global(name) ?? name, type: signature, loc: method.loc } as const;
  return { source: { ...method, kind: "functionDeclaration", name }, environment, signature, binding, ...methodAbort(method, context), ...inline === undefined ? {} : { inline } };
};

// The impl gives each of the cap's associated types once, `type Output = i64;`, and no other.
const associatedTypes = (source: Readonly<ImplSource>, definition: Readonly<CapabilityDefinition>, resolve: (type: SyntaxType) => Type): Fill => {
  const names = new Set<string>();
  for (const member of source.associated) {
    uniqueName(names, member, "associated type");
    if (!definition.associated.some((parameter) => parameter.name === member.name)) { fail(member.loc, `${definition.name} has no associated type ${member.name}`); }
  }
  return (parameter) => {
    const member = source.associated.find((candidate) => candidate.name === parameter.name);
    return member?.type === undefined ? fail(member?.loc ?? source.loc, `impl lacks type ${parameter.name} of ${definition.name}`) : resolve(member.type);
  };
};

// A cap with Self has it written before the cap, and a cap without Self is written alone.
const checkSelf = (source: Readonly<ImplSource>, definition: Readonly<CapabilityDefinition>): void => {
  const hasSelf = definition.typeParameters[0]?.name === "Self";
  if (source.self === undefined && hasSelf) { fail(source.capability.loc, `cap ${definition.name} has Self; write it before the cap, Self: ${definition.name}`); }
  if (source.self !== undefined && !hasSelf) { fail(source.self.loc, `cap ${definition.name} has no Self; write it alone after =, impl name() = ${definition.name}`); }
};
// The instance `Option[T]: PartialEq` names, PartialEq[Option[T]]. A named impl of a cap without Self writes the cap alone,
// `impl quiet() = Clock`, and a cap with Self always has it written.
const implInstance = (source: Readonly<ImplSource>, scope: Scope, environment: Scope): Instance => {
  const definition = capabilityProjection(source.capability, environment) ?? (source.capability.kind === "nameType" ? scope.capabilities.get(source.capability.name) ?? scope.implementedImplicit(source.capability.name) : undefined);
  const fill = definition === undefined ? undefined : associatedTypes(source, definition, (type) => scope.resolveType(type, environment));
  if (definition !== undefined) { checkSelf(source, definition); }
  const instance = scope.resolveEffect(source.capability, environment, { self: source.self === undefined ? undefined : scope.resolveType(source.self, environment), fill, implemented: true });
  if (instance.kind !== "capability") { return fail(source.capability.loc, "an impl names a cap"); }
  checkOperations(source, instance.definition);
  return instance;
};

// A bound that leaves an associated type unwritten adds a hidden type parameter to the impl, which resolution infers.
// Each bound brings its supers, as a function's do.
const implBounds = (source: Readonly<Pick<ImplSource, "typeParameters" | "loc"> & { readonly effects?: ImplSource["effects"] }>, scope: Scope, environment: Scope): Pick<MethodScope, "typeParameters" | "requirements"> => {
  const declared = source.typeParameters.map((parameter) => environment.bindType(parameter.name, parameter.loc));
  const { fill, hidden } = hiddenParameters(source.loc);
  const bounds = source.typeParameters.flatMap((parameter, position) => parameter.bounds.map((bound) => scope.resolveEffect(bound, environment, { self: declared[position], fill })));
  const requirements = withSupers([...bounds, ...(source.effects ?? []).map((effect) => scope.resolveEffect(effect, environment, { fill }))]);
  for (const requirement of requirements) { environment.bindInstance(requirement); }
  return { typeParameters: [...declared, ...hidden], requirements };
};

// The type whose type impl holds a named impl, by its enum or built-in name.
const ownerOf = (source: Readonly<ImplSource>, scope: Scope, environment: Scope): Pick<ImplDefinition, "owner"> => {
  const owned = source.owner === undefined ? undefined : scope.resolveType(source.owner, environment);
  if (owned?.kind === "enum") { return { owner: owned.definition }; }
  return owned?.kind === "integer" || owned?.kind === "primitive" ? { owner: owned.name } : {};
};
// The module that declares an impl and its package, when the scope is a named module.
const moduleOf = (scope: Scope): Pick<ImplDefinition, "module" | "package"> => {
  const { naming } = scope.options;
  return naming === undefined ? {} : { module: naming.module, package: naming.package };
};
// An unnamed impl outside the packages of its cap and of the head types in its instance is a declaration error.
const notOrphan = (source: Readonly<ImplSource>, instance: Instance, scope: Scope): Instance => {
  const orphan = orphanReason({ name: source.name, instance, ...moduleOf(scope) });
  return orphan === undefined ? instance : fail(source.loc, `impl of {${typeName(instance)}} is an orphan: ${orphan}`);
};
// `impl[T: PartialEq] Option[T]: PartialEq { … }`: the bounds become requirements of every method.
const implHeader = (source: Readonly<ImplSource>, index: number, context: Readonly<ImplScope>): ImplHeader => {
  const { scope } = context;
  const environment = context.child(scope);
  const { typeParameters, requirements } = implBounds(source, scope, environment);
  const instance = notOrphan(source, implInstance(source, scope, environment), scope);
  const name = hiddenName(index);
  uniqueName(context.names, { name, loc: source.loc }, "top-level name");
  const abort = source.abort === undefined ? undefined : scope.resolveType(source.abort, environment);
  const methods = source.methods.map((method) => methodHeader(method, { ...context, environment, index, instance, typeParameters, requirements, abort, implName: source.name }));
  const bindings = methods.map((method) => ({ operation: method.source.name.slice(name.length + 1), binding: method.binding }));
  return { definition: { name: source.name, global: scope.options.naming?.global(name) ?? name, ...moduleOf(scope), loc: source.loc, typeParameters, requirements, instance, methods: bindings, ...abort === undefined ? {} : { abort }, ...ownerOf(source, scope, environment) }, methods };
};

// An impl written in a with checks its fns as an impl declaration does, against the instance the with writes.
// An impl written in a with checks its fns as clauses, which take no attributes.
const checkInlineMethods = (source: Readonly<Pick<ImplSource, "methods" | "loc">>, instance: Instance): void => {
  const marked = source.methods.find((method) => (method.attributes ?? []).length > 0);
  if (marked !== undefined) { fail(marked.loc, "an impl written in a with takes no attributes on its fns"); }
  checkOperations({ ...source, kind: "implDeclaration", name: undefined, typeParameters: [], effects: [], self: undefined, capability: { kind: "unitType", loc: source.loc }, abort: undefined, associated: [] }, instance.definition);
};

export { checkInlineMethods, checkSignature, fnRefusal, implBounds };
export const implHeaders = (sources: readonly ImplSource[], context: Readonly<ImplScope>): readonly ImplHeader[] => sources.map((source, index) => implHeader(source, index, context));
