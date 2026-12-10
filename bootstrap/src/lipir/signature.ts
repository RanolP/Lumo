import type { Binder, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Projection, Scope } from "#src/lipir/projection.ts";
import type { TypedFunctionDeclaration } from "#src/typing/typed.ts";
import { describeCapability } from "#src/types/describe.ts";
import { variable } from "#src/lipir/projection.ts";
import { written } from "#src/lipir/lower-type.ts";

// How an LTIR function's parameters and effects become a LIPIR function's: its named effects and values are parameters,
// And its unnamed effects are slots of the evidence record it takes, which the body reads by key and by the cap's
// Written form; `$capabilities` names the record.

type Shape = Readonly<Pick<TypedFunctionDeclaration, "effects" | "parameters" | "evidenceKeys" | "result" | "typeParameters">>;

interface Signature { readonly evidence: Binder; readonly parameters: readonly Binder[]; readonly result: Type; readonly setup: readonly Stmt[]; readonly scope: Scope }

const binder = (projection: Projection, prefix: string, type: Type): Binder => ({ name: projection.local(prefix, type), type });

const received = (shape: Shape, projection: Projection): readonly { readonly key: string; readonly written: string; readonly local: Binder }[] => {
  const unnamed = shape.effects.filter((effect) => effect.name === undefined);
  return shape.evidenceKeys.map((key, index) => {
    const effect = unnamed.at(index);
    if (effect === undefined) {throw new Error("internal error: requirement evidence has no effect");}
    return { key, written: describeCapability(effect), local: binder(projection, "evidence", projection.lowering.cap(effect)) };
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
  const env = new Map([...outer.env, ["$capabilities", variable(evidence.name)], ...evidences.flatMap(({ key, written: form, local }) => [[key, variable(local.name)], [form, variable(local.name)]] as const), ...[...named, ...values].map(([from, to]) => [from, variable(to.name)] as const)]);
  const setup = evidences.map(({ key, local }): Stmt => ({ kind: "let", name: local.name, type: local.type, value: { kind: "slot", record: variable(evidence.name), key } }));
  return { evidence, parameters: [...named, ...values].map(([, local]) => local), result: projection.lowering.lower(shape.result), setup, scope: { ...outer, env, typeParameters: [...outer.typeParameters, ...written(shape.typeParameters)] } };
};

export { signature };
