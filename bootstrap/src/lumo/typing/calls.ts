import type { CapabilityDefinition, FunctionType, ImplDefinition, Type, TypeInference, TypeParameter, VariantDefinition } from "#src/lumo/typing/types.ts";
import { fail, typeName } from "#src/lumo/typing/types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import type { Expression as SourceExpression } from "#src/lumo/syntax.ts";
import { namedFields } from "#src/lumo/typing/exhaustiveness.ts";
import { visibleImpls } from "#src/lumo/typing/resolve.ts";

type Dotted = Extract<SourceExpression, { readonly kind: "dottedAccess" | "dottedCall" | "recordConstruction" }>;
type Operation = CapabilityDefinition["operations"][number];
interface Target { readonly capability: CapabilityDefinition; readonly operation: Operation }
interface Lookup {
  readonly environment: Scope;
  readonly effects: readonly Type[];
  readonly inference: Readonly<InstanceType<typeof TypeInference>>;
  readonly loc: Loc;
}

// The function a callee holds, unboxed.
const callable = (type: Type, loc: Loc): FunctionType => {
  const unboxed = type.kind === "box" ? type.type : type;
  if (unboxed.kind !== "function") { return fail(loc, `cannot call ${typeName(unboxed)}`); }
  return unboxed;
};
// The field values a construction gives, in its variant's field form.
const constructionValues = (source: Dotted, variant: VariantDefinition): readonly SourceExpression[] => {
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
  const bound = effects.some((effect) => effect.kind === "capability" && effect.definition === capability && effect.arguments.length > 0 && inference.equal(effect.arguments[0], receiver));
  return bound || visibleImpls(environment).some((impl: Readonly<ImplDefinition>) => impl.name === undefined && impl.instance.definition === capability && impl.instance.arguments.length > 0 && headMatches({ pattern: impl.instance.arguments[0], free: impl.typeParameters }, receiver, inference));
};

// The caps a module sees: its own, core's, and those of the modules it imports directly.
const visibleCaps = (environment: Scope): readonly CapabilityDefinition[] => {
  const modules = new Set([environment, ...environment.imports.values(), ...environment.options.prelude === undefined ? [] : [environment.options.prelude]]);
  const caps = new Set<CapabilityDefinition>();
  for (const module of modules) { for (const capability of module.capabilities.values()) { caps.add(capability); } }
  return [...caps];
};

// The second layer: an operation `name` whose first parameter is Self, of a visible cap that has an instance for the receiver.
const operations = (name: string, receiver: Type, lookup: Lookup): readonly Target[] => visibleCaps(lookup.environment).flatMap((capability): readonly Target[] => {
  const operation = capability.operations.find((candidate) => candidate.name === name);
  const [self] = capability.typeParameters;
  if (operation === undefined || capability.implicit || operation.trap || self.name !== "Self" || operation.signature.parameters.at(0) !== self) { return []; }
  return hasInstance(capability, receiver, lookup) ? [{ capability, operation }] : [];
});

// What `a.name(…)` calls. The layers are searched in order and the first with a candidate decides: the type's own impl and
// Ext impls, the first and third, are not yet in the compiler, so only cap operations are found.
const ufcsTarget = (name: string, receiver: Type, lookup: Lookup): Target => {
  const resolved = lookup.inference.resolve(receiver);
  if (resolved.kind === "parameter" && !lookup.inference.settled(resolved)) { return fail(lookup.loc, `the receiver's type must be known to call .${name}(); annotate it`); }
  const found = operations(name, resolved, lookup);
  if (found.length > 1) { return fail(lookup.loc, `.${name}() on ${typeName(resolved)} could be ${found.map((target) => `${target.capability.name}.${name}`).join(" or ")}; call one of them by its name`); }
  const target = found.at(0) ?? fail(lookup.loc, `${typeName(resolved)} has no function ${name}; a free function is not called as a.${name}()`);
  return target.operation.signature.modes?.[0] === "let" ? fail(lookup.loc, `${target.capability.name}.${name} takes its first parameter as let, so it is not called as a.${name}()`) : target;
};

export { callable, constructionValues, isPlace, isValue, ufcsTarget };
export type { Dotted };
