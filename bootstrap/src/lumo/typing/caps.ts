import type { Attribute, Declaration, Type as SyntaxType } from "#src/lumo/syntax.ts";
import type { CapabilityDefinition, CapabilityType, FunctionType, Type, TypeParameter } from "#src/lumo/typing/types.ts";
import { capabilityProjection, signatureMentionsSelf, unbounded, uniqueName } from "#src/lumo/typing/signature-syntax.ts";
import { inheritedOperations, ownInstance } from "#src/lumo/typing/supers.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { bindInstances } from "#src/lumo/typing/associated.ts";
import { fail } from "#src/lumo/typing/types.ts";
import { targetType } from "#src/lumo/typing/type-declarations.ts";

type CapSource = Extract<Declaration, { readonly kind: "capDeclaration" }>;
type Child = (parent: Scope) => Scope;
interface CapHeader {
  readonly source: CapSource;
  readonly environment: Scope;
  readonly definition: CapabilityDefinition;
  readonly addOperation: (operation: CapabilityDefinition["operations"][number]) => void;
  readonly addSuper: (instance: CapabilityType) => void;
}
// An operation that writes ensures, whose names resolve in the operation's scope; its effects are its own and its cap's.
interface OperationHeader {
  readonly capability: CapabilityDefinition;
  readonly source: CapSource["operations"][number];
  readonly environment: Scope;
  readonly signature: FunctionType;
  readonly effects: readonly Type[];
}
// The module's cap declarations, which a cap's supers may name before their headers exist.
interface SelfSearch { readonly scope: Scope; readonly sources: readonly CapSource[]; readonly visited: Readonly<Set<string>> }

// `#[builtins.implicit]` marks a cap and `#[builtins.trap]` an operation, in core only.
const marked = (scope: Scope, attributes: readonly Attribute[], allowed: string): boolean => {
  for (const attribute of attributes) {
    const name = attribute.path.join(".");
    if (name !== allowed) { fail(attribute.loc, `unknown attribute ${name} here`); }
    if (!scope.inCore()) { fail(attribute.loc, `attribute ${name} is for the core library`); }
    if (attribute.arguments.length > 0) { fail(attribute.loc, `attribute ${name} takes no arguments`); }
  }
  return attributes.length > 0;
};
// A trap operation does not return, so its result is !.
const isTrap = (scope: Scope, operation: CapSource["operations"][number], signature: Readonly<FunctionType>): boolean => {
  const trap = marked(scope, operation.attributes, "builtins.trap");
  if (trap && signature.result.kind !== "never") { fail(operation.loc, "a trap operation's result is !"); }
  return trap;
};
// `fn! op` may abort to the with that chose its impl; a trap ends the process instead, so it is never fn!.
const abortable = (operation: CapSource["operations"][number]): boolean => {
  if (operation.aborts && operation.attributes.length > 0) { fail(operation.loc, "a trap operation ends the process and is not fn!"); }
  return operation.aborts;
};

// The cap a super names, `PartialOrd` or `util.Clock`, once its header exists.
const superCap = (written: SyntaxType, environment: Scope): CapabilityDefinition | undefined => written.kind === "nameType" && environment.typeParameter(written.name) === undefined
  ? environment.capabilities.get(written.name)
  : capabilityProjection(written, environment);
// A cap has Self when its operations write it or a super has it. A visited cap counts as none; a cycle is reported later.
const hasSelf = (search: SelfSearch, source: CapSource): boolean => {
  if (source.operations.some((operation) => signatureMentionsSelf(operation))) { return true; }
  if (search.visited.has(source.name)) { return false; }
  search.visited.add(source.name);
  return source.supers.some((written) => {
    const local = written.kind === "nameType" ? search.sources.find((candidate) => candidate.name === written.name) : undefined;
    return local === undefined ? superCap(written, search.scope)?.typeParameters[0]?.name === "Self" : hasSelf(search, local);
  });
};

// An associated type is a parameter each use infers. An implicit cap's are its target's to give, one for the whole program,
// So they are types of their own.
const bindAssociated = (environment: Scope, source: CapSource, declared: readonly TypeParameter[]): readonly TypeParameter[] => source.associated.flatMap((member) => {
  if (member.type !== undefined) { return fail(member.loc, "a cap's associated type takes no default; each impl gives it"); }
  if (source.attributes.length === 0) { return [environment.bindType(member.name, member.loc)]; }
  const definition = targetType(environment, source.name, member.name) ?? fail(member.loc, `no type is declared for ${source.name}.${member.name}`);
  environment.bindMember(member.name, { kind: "enum", definition, arguments: declared });
  return [];
});

// A cap's type parameters are Self when it has one, then those it declares, then its associated types:
// `cap Add[R] { type Output; … }` is LMIR `cap Add[Self, R, Output]`. An implicit cap keeps its own name in LTIR.
const bindParameters = (environment: Scope, source: CapSource, self: boolean): { readonly parameters: readonly TypeParameter[]; readonly associated: readonly TypeParameter[] } => {
  unbounded(source.typeParameters);
  const names = new Set<string>();
  for (const member of source.associated) { uniqueName(names, member, "associated type"); }
  const selves = self ? [environment.bindType("Self", source.loc)] : [];
  const declared = source.typeParameters.map((parameter) => environment.bindType(parameter.name, parameter.loc));
  const associated = bindAssociated(environment, source, declared);
  return { parameters: [...selves, ...declared, ...associated], associated };
};

const capHeader = (scope: Scope, source: CapSource, { child, sources }: { readonly child: Child; readonly sources: readonly CapSource[] }): CapHeader => {
  const operations: CapabilityDefinition["operations"][number][] = [];
  const supers: CapabilityType[] = [];
  const implicit = marked(scope, source.attributes, "builtins.implicit");
  const environment = child(scope);
  const { parameters, associated } = bindParameters(environment, source, hasSelf({ scope, sources, visited: new Set() }, source));
  const global = implicit ? undefined : scope.options.naming?.global(source.name);
  const { naming } = scope.options;
  const definition: CapabilityDefinition = { name: source.name, loc: source.loc, implicit, ...implicit && source.associated.length > 0 ? { targets: true as const } : {}, typeParameters: parameters, associated, operations, supers, ...global === undefined ? {} : { global }, ...naming === undefined ? {} : { module: naming.module, package: naming.package } };
  scope.capabilities.set(source.name, definition);
  return { source, environment, definition, addOperation: (operation): void => { operations.push(operation); }, addSuper: (instance): void => { supers.push(instance); } };
};

// `cap Ord: PartialOrd` has the super instance `PartialOrd[Self]`: a super with Self takes the cap's, unwritten. A super's
// Associated types are written; leaving one to be inferred is not yet supported.
const resolveSupers = (scope: Scope, { source, environment, definition, addSuper }: Readonly<CapHeader>): void => {
  const [self] = definition.typeParameters;
  for (const written of source.supers) {
    const given = superCap(written, environment)?.typeParameters[0]?.name === "Self" ? self : undefined;
    const fill = (parameter: TypeParameter): never => fail(written.loc, `write the super cap's associated type ${parameter.name}; inferring it is not yet supported`);
    const resolved = scope.resolveEffect(written, environment, { self: given, fill });
    const instance = resolved.kind === "capability" ? resolved : fail(written.loc, "a cap's super must be a cap");
    if (instance.definition.implicit !== definition.implicit) { fail(written.loc, definition.implicit ? `implicit cap ${definition.name} has a super ${instance.definition.name} that is not implicit` : `cap ${definition.name} is not implicit, so its super ${instance.definition.name} may not be`); }
    addSuper(instance);
  }
};
// Following supers never leads back to the cap.
const checkCycle = (root: CapabilityDefinition, current: CapabilityDefinition = root, visited: Readonly<Set<CapabilityDefinition>> = new Set()): void => {
  if (current.supers.some(({ definition }) => definition === root)) { fail(root.loc, `cap ${root.name} is its own super cap`); }
  for (const { definition } of current.supers.filter((instance) => !visited.has(instance.definition))) {
    visited.add(definition);
    checkCycle(root, definition, visited);
  }
};

const contractHeader = (capability: CapabilityDefinition, header: Pick<OperationHeader, "source" | "environment" | "signature">): readonly OperationHeader[] => {
  if (header.source.ensures === undefined) { return []; }
  const effects = [ownInstance(capability), ...header.signature.effects];
  bindInstances(header.environment, effects);
  return [{ capability, ...header, effects }];
};

const checkOperation = (operation: CapSource["operations"][number]): void => {
  if (operation.typeParameters.length > 0) { fail(operation.loc, "operations with type parameters are not yet supported"); }
};

// An operation requires its own cap, so performing it needs the cap in the enclosing function's effects.
const completeOperation = (scope: Scope, { operation, definition, environment, addOperation }: Pick<CapHeader, "definition" | "environment" | "addOperation"> & { readonly operation: CapSource["operations"][number] }): readonly OperationHeader[] => {
  checkOperation(operation);
  const signature = scope.resolveSignature(operation, environment);
  addOperation({ name: operation.name, loc: operation.loc, parameterNames: operation.parameters.map((parameter) => parameter.name), trap: isTrap(scope, operation, signature), aborts: abortable(operation), signature: { ...signature, effects: [ownInstance(definition), ...signature.effects] } });
  return contractHeader(definition, { source: operation, environment, signature });
};
// The cap's own operations, then those it takes from its supers.
const completeCap = (scope: Scope, { source, environment, definition, addOperation }: Readonly<CapHeader>, child: Child): readonly OperationHeader[] => {
  const names = new Set<string>();
  const contracted = source.operations.flatMap((operation) => {
    uniqueName(names, operation, "operation");
    return completeOperation(scope, { operation, definition, environment: child(environment), addOperation });
  });
  for (const operation of inheritedOperations(definition, source.loc)) { addOperation(operation); }
  return contracted;
};

// Supers resolve once every cap has its header, and before any operation.
const completeCaps = (scope: Scope, headers: readonly CapHeader[], child: Child): readonly OperationHeader[] => {
  for (const header of headers) { resolveSupers(scope, header); }
  for (const header of headers) { checkCycle(header.definition); }
  // A cap takes its supers' operations, so a super of this module is completed before it.
  const completed = new Set<CapabilityDefinition>();
  const complete = (header: Readonly<CapHeader>): readonly OperationHeader[] => {
    if (completed.has(header.definition)) { return []; }
    completed.add(header.definition);
    const supers = headers.filter(({ definition }) => header.definition.supers.some((instance) => instance.definition === definition));
    return [...supers.flatMap((each) => complete(each)), ...completeCap(scope, header, child)];
  };
  return headers.flatMap((header) => complete(header));
};

// Every cap is named before any operation's signature is resolved, so operations may mention each other's caps' types.
// The prelude's caps come first, as its types do; implicit caps stay out, since only operators reach them.
const declareCaps = (scope: Scope, declarations: readonly Declaration[], child: Child): { readonly capabilities: readonly CapabilityDefinition[]; readonly operations: readonly OperationHeader[] } => {
  for (const [name, definition] of scope.options.prelude?.capabilities ?? []) { if (!definition.implicit) { scope.capabilities.set(name, definition); } }
  const sources = declarations.filter((declaration) => declaration.kind === "capDeclaration");
  const headers = sources.map((source) => capHeader(scope, source, { child, sources }));
  const operations = completeCaps(scope, headers, child);
  return { capabilities: headers.map((header) => header.definition), operations };
};

export { declareCaps };
export type { OperationHeader };
