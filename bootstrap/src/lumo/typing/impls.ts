import type { CapabilityDefinition, FunctionType, ImplDefinition, Type, TypeParameter } from "#src/lumo/typing/types.ts";
import type { Declaration, MethodDeclaration } from "#src/lumo/syntax.ts";
import { TypeInference, fail, substitute } from "#src/lumo/typing/types.ts";
import type { FunctionHeader } from "#src/lumo/typing/signature-syntax.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { uniqueName } from "#src/lumo/typing/signature-syntax.ts";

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
// A method takes its operation's parameters and returns its result.
const checkSignature = (method: Readonly<MethodDeclaration>, signature: Readonly<FunctionType>, instance: Instance): void => {
  const expected = expectedSignature(instance, method.name);
  if (expected === undefined) { return; }
  const types = new TypeInference();
  const parameters = signature.parameters.length === expected.parameters.length && signature.parameters.every((type, index) => types.equal(type, expected.parameters[index]));
  if (!parameters || !types.equal(signature.result, expected.result)) { fail(method.loc, `fn ${method.name} does not match its operation's signature`); }
};
const checkOperations = (source: Readonly<ImplSource>, definition: Readonly<CapabilityDefinition>): void => {
  const missing = definition.operations.find((operation) => !source.methods.some((method) => method.name === operation.name));
  if (missing !== undefined) { fail(source.loc, `impl lacks fn ${missing.name} of ${definition.name}`); }
  const extra = source.methods.find((method) => !definition.operations.some((operation) => operation.name === method.name));
  if (extra !== undefined) { fail(extra.loc, `${definition.name} has no operation ${extra.name}`); }
};

// A method is a function of the impl's type parameters that requires the impl's bounds and nothing else.
const methodHeader = (method: Readonly<MethodDeclaration>, context: Readonly<MethodScope>): FunctionHeader => {
  if (method.typeParameters.length > 0 || method.effects.length > 0) { return fail(method.loc, "an impl's fn takes no type parameters or effects; write bounds on the impl"); }
  const name = hiddenName(context.index, method.name);
  uniqueName(context.names, { name, loc: method.loc }, "top-level name");
  const environment = context.child(context.environment);
  const resolved = context.scope.resolveSignature(method, environment);
  const signature: FunctionType = { ...resolved, typeParameters: context.typeParameters, effects: context.requirements };
  checkSignature(method, signature, context.instance);
  const binding = { kind: "function", name: context.scope.options.naming?.global(name) ?? name, type: signature, loc: method.loc } as const;
  return { source: { ...method, kind: "functionDeclaration", name }, environment, signature, binding };
};

// The instance `Option[T]: PartialEq` names, PartialEq[Option[T]].
const implInstance = (source: Readonly<ImplSource>, scope: Scope, environment: Scope): Instance => {
  const instance = scope.resolveEffect(source.capability, environment, scope.resolveType(source.self, environment));
  if (instance.kind !== "capability") { return fail(source.capability.loc, "an impl names a cap"); }
  checkOperations(source, instance.definition);
  return instance;
};

const implBounds = (source: Readonly<ImplSource>, scope: Scope, environment: Scope): Pick<MethodScope, "typeParameters" | "requirements"> => {
  const typeParameters = source.typeParameters.map((parameter) => environment.bindType(parameter.name, parameter.loc));
  const requirements = source.typeParameters.flatMap((parameter, position) => parameter.bounds.map((bound) => scope.resolveEffect(bound, environment, typeParameters[position])));
  return { typeParameters, requirements };
};

// `impl[T: PartialEq] Option[T]: PartialEq { … }`: the bounds become requirements of every method.
const implHeader = (source: Readonly<ImplSource>, index: number, context: Readonly<ImplScope>): ImplHeader => {
  const { scope } = context;
  const environment = context.child(scope);
  const { typeParameters, requirements } = implBounds(source, scope, environment);
  const instance = implInstance(source, scope, environment);
  const name = hiddenName(index);
  uniqueName(context.names, { name, loc: source.loc }, "top-level name");
  const methods = source.methods.map((method) => methodHeader(method, { ...context, environment, index, instance, typeParameters, requirements }));
  const global = scope.options.naming?.global(name) ?? name;
  const bindings = methods.map((method) => ({ operation: method.source.name.slice(name.length + 1), binding: method.binding }));
  return { definition: { name: source.name, global, loc: source.loc, typeParameters, requirements, instance, methods: bindings }, methods };
};

export const implHeaders = (sources: readonly ImplSource[], context: Readonly<ImplScope>): readonly ImplHeader[] => sources.map((source, index) => implHeader(source, index, context));
