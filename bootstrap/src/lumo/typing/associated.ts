import type { CapabilityType, Type, TypeParameter } from "#src/lumo/typing/types.ts";
import { TypeInference, fail, typeName } from "#src/lumo/typing/types.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import type { Type as SyntaxType } from "#src/lumo/syntax.ts";
import { targetType } from "#src/lumo/typing/type-declarations.ts";
import { withSupers } from "#src/lumo/typing/supers.ts";

type Projection = Extract<SyntaxType, { readonly kind: "projectionType" }>;
// Gives an associated type parameter of a cap the type an instance takes for it.
type Fill = (parameter: TypeParameter) => Type;

// A cap instance's arguments before its associated types: Self and those it declares. Resolution matches on these alone.
const inputs = (instance: CapabilityType): readonly Type[] => instance.arguments.slice(0, instance.arguments.length - instance.definition.associated.length);
const outputs = (instance: CapabilityType): readonly Type[] => instance.arguments.slice(instance.arguments.length - instance.definition.associated.length);

// A bound or effect that leaves its associated types unwritten, `T: Add[T]`, gets a hidden type parameter for each, named
// So that it differs from every parameter the source can write.
const hiddenParameters = (loc: TypeParameter["loc"]): { readonly fill: Fill; readonly hidden: readonly TypeParameter[] } => {
  const hidden: TypeParameter[] = [];
  return { hidden, fill: (parameter): Type => {
    const fresh: TypeParameter = { kind: "parameter", name: `_${parameter.name}${hidden.length}`, loc };
    hidden.push(fresh);
    return fresh;
  } };
};

// Gives a scope the instances its bounds and effects name and those they hold, which projections read.
const bindInstances = (environment: Scope, effects: readonly Type[]): void => {
  for (const effect of withSupers(effects)) { environment.bindInstance(effect); }
};

const sameInputs = (left: CapabilityType, right: CapabilityType): boolean => {
  const types = new TypeInference();
  const written = inputs(right);
  return left.definition === right.definition && inputs(left).every((argument, index) => types.equal(argument, written[index]));
};

// The instances that give the member: those of the cap `Add[L, R]` names, or, for `L.Output`, those whose Self is L.
const projected = (source: Projection, environment: Scope, resolve: (type: SyntaxType) => Type): readonly CapabilityType[] => {
  const { base } = source;
  const cap = base.kind === "nameType" && environment.typeParameter(base.name) === undefined ? environment.capabilities.get(base.name) : undefined;
  const given = environment.givens().filter((instance) => instance.definition.associated.some((parameter) => parameter.name === source.member));
  if (cap === undefined) {
    const self = resolve(base);
    return given.filter((instance) => instance.definition.typeParameters[0]?.name === "Self" && new TypeInference().equal(instance.arguments[0], self));
  }
  const wanted: CapabilityType = { kind: "capability", definition: cap, arguments: [...base.kind === "nameType" ? base.arguments.map(resolve) : [], ...cap.associated] };
  return given.filter((instance) => sameInputs(instance, wanted));
};

// `Array[T].Vec`, a type the target gives a cap of this module.
const targetProjection = ({ base, member, loc }: Projection, environment: Scope, resolve: (type: SyntaxType) => Type): Type | undefined => {
  const definition = base.kind === "nameType" && environment.typeParameter(base.name) === undefined ? targetType(environment, base.name, member) : undefined;
  if (definition === undefined || base.kind !== "nameType") { return undefined; }
  if (base.arguments.length !== definition.typeParameters.length) { return fail(loc, `cap ${base.name} takes ${definition.typeParameters.length} type argument(s), got ${base.arguments.length}`); }
  return { kind: "enum", definition, arguments: base.arguments.map(resolve) };
};

// `Add[L, R].Output` or `L.Output` is the type a bound of the enclosing function or impl gives that member.
const associatedProjection = (source: Projection, environment: Scope, resolve: (type: SyntaxType) => Type): Type => {
  const target = targetProjection(source, environment, resolve);
  if (target !== undefined) { return target; }
  const found = projected(source, environment, resolve);
  if (found.length > 1) { return fail(source.loc, `${source.member} is ambiguous: ${found.map((instance) => typeName(instance)).join(" and ")} both give it`); }
  if (found.length === 0) { return fail(source.loc, `no bound in scope gives ${source.member}`); }
  const [instance] = found;
  return outputs(instance)[instance.definition.associated.findIndex((parameter) => parameter.name === source.member)];
};

export { associatedProjection, bindInstances, hiddenParameters, inputs, outputs, sameInputs };
export type { Fill };
