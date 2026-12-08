import type { Attribute, Declaration } from "#src/lumo/syntax.ts";
import type { CapabilityDefinition, TypeParameter } from "#src/lumo/typing/types.ts";
import { signatureMentionsSelf, unbounded, uniqueName } from "#src/lumo/typing/signature-syntax.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { fail } from "#src/lumo/typing/types.ts";

type CapSource = Extract<Declaration, { readonly kind: "capDeclaration" }>;
type Child = (parent: Scope) => Scope;
interface CapHeader {
  readonly source: CapSource;
  readonly environment: Scope;
  readonly definition: CapabilityDefinition;
  readonly addOperation: (operation: CapabilityDefinition["operations"][number]) => void;
}

// `#[builtins.implicit]` marks a cap and `#[builtins.trap]` an operation, in core only.
const marked = (scope: Scope, attributes: readonly Attribute[], allowed: string): boolean => {
  for (const attribute of attributes) {
    const name = attribute.path.join(".");
    if (name !== allowed) { fail(attribute.loc, `unknown attribute ${name} here`); }
    if (!scope.inCore()) { fail(attribute.loc, `attribute ${name} is for the core library`); }
  }
  return attributes.length > 0;
};

// A cap's type parameters are Self when its operations write it, then those it declares, then its associated types:
// `cap Add[R] { type Output; … }` is LMIR `cap Add[Self, R, Output]`. An implicit cap keeps its own name in LTIR.
const bindParameters = (environment: Scope, source: CapSource): { readonly parameters: readonly TypeParameter[]; readonly associated: readonly TypeParameter[] } => {
  unbounded(source.typeParameters);
  const names = new Set<string>();
  for (const member of source.associated) { uniqueName(names, member, "associated type"); }
  const self = source.operations.some((operation) => signatureMentionsSelf(operation)) ? [environment.bindType("Self", source.loc)] : [];
  const declared = source.typeParameters.map((parameter) => environment.bindType(parameter.name, parameter.loc));
  const associated = source.associated.map((member) => member.type === undefined ? environment.bindType(member.name, member.loc) : fail(member.loc, "a cap's associated type takes no default; each impl gives it"));
  return { parameters: [...self, ...declared, ...associated], associated };
};

const capHeader = (scope: Scope, source: CapSource, child: Child): CapHeader => {
  const operations: CapabilityDefinition["operations"][number][] = [];
  const implicit = marked(scope, source.attributes, "builtins.implicit");
  const environment = child(scope);
  const { parameters, associated } = bindParameters(environment, source);
  const global = implicit ? undefined : scope.options.naming?.global(source.name);
  const definition: CapabilityDefinition = { name: source.name, loc: source.loc, implicit, typeParameters: parameters, associated, operations, ...global === undefined ? {} : { global } };
  scope.capabilities.set(source.name, definition);
  return { source, environment, definition, addOperation: (operation): void => { operations.push(operation); } };
};

// An operation requires its own cap, so performing it needs the cap in the enclosing function's effects.
const completeCap = (scope: Scope, { source, environment, definition, addOperation }: Readonly<CapHeader>, child: Child): void => {
  const names = new Set<string>();
  for (const operation of source.operations) {
    uniqueName(names, operation, "operation");
    const trap = marked(scope, operation.attributes, "builtins.trap");
    if (operation.typeParameters.length > 0 || (operation.effects.length > 0 && !definition.implicit)) { fail(operation.loc, "operations with type parameters or effects are not yet supported"); }
    const signature = scope.resolveSignature(operation, child(environment));
    if (trap && signature.result.kind !== "unit") { fail(operation.loc, "a trap operation has no result"); }
    addOperation({ name: operation.name, loc: operation.loc, trap, signature: { ...signature, effects: [{ kind: "capability", definition, arguments: definition.typeParameters }, ...signature.effects] } });
  }
};

// Every cap is named before any operation's signature is resolved, so operations may mention each other's caps' types.
// The prelude's caps come first, as its types do; implicit caps stay out, since only operators reach them.
const declareCaps = (scope: Scope, declarations: readonly Declaration[], child: Child): readonly CapabilityDefinition[] => {
  for (const [name, definition] of scope.options.prelude?.capabilities ?? []) { if (!definition.implicit) { scope.capabilities.set(name, definition); } }
  const headers = declarations.filter((declaration) => declaration.kind === "capDeclaration").map((source) => capHeader(scope, source, child));
  for (const header of headers) { completeCap(scope, header, child); }
  return headers.map((header) => header.definition);
};

export { declareCaps };
