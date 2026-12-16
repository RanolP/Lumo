import type { Binder, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Projection, Scope } from "#src/lipir/projection.ts";
import { nameKey, variableKey } from "#src/effects/variables.ts";
import type { EffectReference } from "#src/syntax.ts";
import type { TypedFunctionDeclaration } from "#src/typing/typed.ts";
import { handedId } from "#src/effects/demand.ts";
import { variable } from "#src/lipir/projection.ts";
import { written } from "#src/lipir/lower-type.ts";

// How an LTIR function's parameters and effects become a LIPIR function's: its named effects and values are parameters,
// And its unnamed effects are slots of the evidence record it takes, which the body reads as the evidence it received
// Under their keys and as the variables their instances name.

type Shape = Readonly<Pick<TypedFunctionDeclaration, "effects" | "parameters" | "evidenceKeys" | "result" | "typeParameters">>;

interface Signature { readonly evidence: Binder; readonly parameters: readonly Binder[]; readonly result: Type; readonly setup: readonly Stmt[]; readonly scope: Scope }

const binder = (projection: Projection, prefix: string, type: Type): Binder => ({ name: projection.local(prefix, type), type });

const received = (shape: Shape, projection: Projection): readonly { readonly key: string; readonly effect: EffectReference; readonly local: Binder }[] => {
  const unnamed = shape.effects.filter((effect) => effect.name === undefined);
  return shape.evidenceKeys.map((key, index) => {
    const effect = unnamed.at(index);
    if (effect === undefined) {throw new Error("internal error: requirement evidence has no effect");}
    return { key, effect, local: binder(projection, "evidence", projection.lowering.cap(effect)) };
  });
};

/**
 * A function's LIPIR signature, and the scope its body sees.
 * @param {Shape} shape The function's effects, parameters, result and type parameters.
 * @param {Scope} outer The scope it is made in; a function term takes the type parameters of its maker too.
 * @param {Projection} projection The projection, for fresh variables and types.
 * @returns {Signature} The signature, the statements that read its evidence and the scope its body sees.
 */
const signature = (shape: Shape, outer: Readonly<Scope>, projection: Projection): Signature => {
  const evidence = binder(projection, "evidence", projection.lowering.evidence(shape.effects));
  const named = shape.effects.flatMap((effect) => effect.name === undefined ? [] : [[effect.name, binder(projection, "capability", projection.lowering.cap(effect))] as const]);
  const values = shape.parameters.map(({ name, type }) => [name, { ...binder(projection, "value", projection.lowering.parameter(type)), ...projection.lowering.borrowed(type) && { borrowed: true } }] as const);
  const evidences = received(shape, projection);
  const bindings = {
    env: new Map([...outer.env, ...values.map(([name, local]: readonly [string, Readonly<Binder>]) => [name, variable(local.name)] as const)]),
    capabilities: new Map([...outer.capabilities, ...named.map(([name, local]) => [nameKey(name), variable(local.name)] as const), ...evidences.map(({ effect, local }) => [variableKey(projection.lowering.aliases, effect), variable(local.name)] as const)]),
    evidence: new Map([...outer.evidence, ...evidences.map(({ key, local }) => [handedId(key), variable(local.name)] as const)]),
    received: variable(evidence.name),
  };
  const setup = evidences.map(({ key, local }): Stmt => ({ kind: "let", name: local.name, type: local.type, value: { kind: "slot", record: variable(evidence.name), key } }));
  return { evidence, parameters: [...named, ...values].map(([, local]) => local), result: projection.lowering.lower(shape.result), setup, scope: { ...outer, ...bindings, typeParameters: [...outer.typeParameters, ...written(shape.typeParameters)] } };
};

export { signature };
