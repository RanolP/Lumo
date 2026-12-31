import type { Binder, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Projection, Scope } from "#src/lipir/projection.ts";
import { nameId, variableId } from "#src/effects/variables.ts";
import type { CapabilityInstance } from "#src/syntax.ts";
import type { TypedFunctionDeclaration } from "#src/typing/typed.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { variable } from "#src/lipir/projection.ts";
import { written } from "#src/lipir/lower-type.ts";

// How an LTIR function's parameters and effects become a LIPIR function's: its named effects and values are parameters,
// And its unnamed effects are slots of the evidence record it takes, by their evidence names, which the body reads as the
// Variables their instances name.

type Shape = Readonly<Pick<TypedFunctionDeclaration, "effects" | "parameters" | "receives" | "result" | "typeParameters">>;

interface Signature { readonly evidence: Binder; readonly parameters: readonly Binder[]; readonly result: Type; readonly setup: readonly Stmt[]; readonly scope: Scope }

const binder = (projection: Projection, prefix: string, type: Type): Binder => ({ name: projection.local(prefix, type), type });

const required = (projection: Projection, effect: CapabilityInstance): Binder => ({ ...binder(projection, "capability", projection.lowering.cap(effect)), key: evidenceName(projection.lowering.aliases, effect) });

const received = (shape: Shape, projection: Projection): readonly { readonly instance: CapabilityInstance; readonly local: Binder }[] => shape.receives.map((instance) => ({ instance, local: binder(projection, "evidence", projection.lowering.cap(instance)) }));

/**
 * A function's LIPIR signature, and the scope its body sees.
 * @param {Shape} shape The function's effects, parameters, result and type parameters.
 * @param {Scope} outer The scope it is made in; a function term takes the type parameters of its maker too.
 * @param {Projection} projection The projection, for fresh variables and types.
 * @returns {Signature} The signature, the statements that read its evidence and the scope its body sees.
 */
const signature = (shape: Shape, outer: Readonly<Scope>, projection: Projection): Signature => {
  const evidence = binder(projection, "evidence", projection.lowering.evidence(shape.effects));
  const named = shape.effects.flatMap((effect) => effect.name === undefined ? [] : [[effect.name, required(projection, effect)] as const]);
  const values = shape.parameters.map(({ name, type }) => [name, { ...binder(projection, "value", projection.lowering.parameter(type)), ...projection.lowering.borrowed(type) && { borrowed: true } }] as const);
  const evidences = received(shape, projection);
  const bindings = {
    env: new Map([...outer.env, ...values.map(([name, local]: readonly [string, Readonly<Binder>]) => [name, variable(local.name)] as const)]),
    capabilities: new Map([...outer.capabilities, ...named.map(([name, local]) => [nameId(name), variable(local.name)] as const), ...evidences.map(({ instance, local }) => [variableId(projection.lowering.aliases, instance), variable(local.name)] as const)]),
    installed: outer.installed,
    received: variable(evidence.name),
  };
  const setup = evidences.map(({ instance, local }): Stmt => ({ kind: "let", name: local.name, type: local.type, value: { kind: "slot", record: variable(evidence.name), key: evidenceName(projection.lowering.aliases, instance) } }));
  return { evidence, parameters: [...named, ...values].map(([, local]) => local), result: projection.lowering.lower(shape.result), setup, scope: { ...outer, ...bindings, typeParameters: [...outer.typeParameters, ...written(shape.typeParameters)] } };
};

export { signature };
