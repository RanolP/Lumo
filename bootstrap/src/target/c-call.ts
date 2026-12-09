import type { CEmission, CScope, CValue, Emitted, OperationInfo, TermOf } from "#src/target/c-block.ts";
import { address, checkAbort, drop, local, move, storage, witness } from "#src/target/c-values.ts";
import { evidenceValue, handout } from "#src/target/c-evidence.ts";
import { shapeOf, writer } from "#src/target/c-block.ts";
import type { CSignature } from "#src/target/c-types.ts";
import type { Type } from "#src/syntax.ts";
import { convert } from "#src/target/c-convert.ts";
import { substitute } from "#src/types/substitute.ts";

interface Invocation {
  readonly shape: CSignature;
  readonly code: string;
  readonly self: string;
  readonly boundary: string;
  readonly typeArguments: readonly Type[];
  readonly arguments: readonly CValue[];
  readonly evidence: string;
  readonly result: CValue;
  readonly release?: CValue;
  readonly abortOwed?: readonly string[];
}
const invocationExpression = (call: Invocation, { scope, out }: Readonly<CEmission>, types: readonly string[]): string => {
  const operands = call.arguments.map((value, index) => {
    const parameter = call.shape.parameters.at(index);
    if (parameter === undefined) {throw new Error("internal error: missing C parameter");}
    return parameter.native === undefined ? address(local(value, { scope, out })) : convert(value, parameter, { scope, out }).expression;
  });
  const argumentsC = [call.evidence, ...types, call.self, call.boundary, ...call.shape.result.native === undefined ? [address(call.result)] : [], ...operands];
  return `${call.code}(${argumentsC.join(", ")})`;

};
const operationOf = (cap: CValue, tag: string, scope: Readonly<CScope>): OperationInfo => {
  const name = cap.type.key.slice("cap:".length);
  const operation = scope.program.capabilities.get(name)?.operations.get(tag);
  if (operation === undefined) {throw new Error(`internal error: missing ${name}.${tag}`);}
  return operation;
};
const invocationContext = (call: Invocation, { scope, out }: Readonly<CEmission>): { readonly current: CEmission; readonly types: readonly string[] } => {
  const types = call.typeArguments.map((type) => witness(scope.program.types.lower(type), { scope, out }));
  const bindings = call.shape.types.flatMap((parameter, index) => {const table = types.at(index); return table === undefined ? [] : [[parameter.name, table] as const];});
  return { current: { scope: { ...scope, witnesses: new Map([...scope.witnesses, ...bindings]) }, out }, types };
};
export const invoke = (call: Invocation, { scope, out }: Readonly<CEmission>): CValue => {
  const { current, types } = invocationContext(call, { scope, out });
  const expression = invocationExpression(call, current, types);
  const result = call.shape.result.native === undefined ? call.result : storage(call.shape.result, { scope, out }, "call_result");
  out.line(call.shape.result.native === undefined ? `${expression};` : `${result.expression} = ${expression};`);
  if (call.release !== undefined) {drop(call.release, { scope, out });}
  checkAbort(call.shape.aborts, call.abortOwed, { scope, out });
  if (call.shape.result.native !== undefined) {move(call.result, convert(result, call.result.type, current), { scope, out });}
  return call.result;
};
export const callTerm = (node: TermOf<"call">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const global = node.callee.kind === "name" ? scope.program.functions.get(node.callee.name) : undefined;
  const callee = global === undefined ? out.take(scope.program.emitTerm(node.callee, scope)) : undefined;
  const shape = shapeOf(global?.type ?? callee?.type ?? scope.result);
  const replacements = new Map(shape.types.flatMap((parameter, index) => {const type = node.typeArguments.at(index); return type === undefined ? [] : [[parameter.name, type] as const];}));
  const values = node.arguments.map((argument, index) => {
    const parameter = shape.parameters.at(index);
    const expected = parameter === undefined ? undefined : scope.program.types.lower(substitute(parameter.source, replacements));
    return out.take(scope.program.emitTerm(argument, scope, expected));
  });
  const evidence = handout(shape, { evidence: node.evidence, arguments: node.capabilityArguments }, { scope, out });
  const result = storage(scope.program.types.lower(node.type), { scope, out }, "call");
  return out.done(invoke({ shape, code: global?.name ?? `(${callee?.expression})->code`, self: callee?.expression ?? "NULL", boundary: callee === undefined ? "NULL" : `(${callee.expression})->env.boundary`, typeArguments: node.typeArguments.filter((type) => type.kind !== "name" || type.name !== "capture"), arguments: values, evidence, result, release: callee, abortOwed: node.abortOwed }, { scope, out }));
};
export const force = (node: TermOf<"force">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const callee = out.take(scope.program.emitTerm(node.value, scope));
  const shape = shapeOf(callee.type);
  const evidence = handout(shape, { evidence: node.evidence }, { scope, out });
  const result = storage(scope.program.types.lower(node.type), { scope, out }, "force");
  return out.done(invoke({ shape, code: `(${callee.expression})->code`, self: callee.expression, boundary: `(${callee.expression})->env.boundary`, typeArguments: [], arguments: [], evidence, result, release: callee, abortOwed: node.abortOwed }, { scope, out }));
};
export const perform = (node: TermOf<"perform">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const cap = scope.capabilities.get(node.capability) ?? evidenceValue(node.evidence ?? node.capability, scope);
  const operation = operationOf(cap, node.tag, scope);
  const declared = shapeOf(operation.type);
  // An operation that requires a cap with an fn! operation, as Memory's region requires AllocError, may abort through it.
  const shape = { ...declared, aborts: declared.aborts || declared.effects.some((effect) => [...scope.program.capabilities.get(effect.capability)?.operations.values() ?? []].some((each) => shapeOf(each.type).aborts)) };
  const values = node.arguments.map((argument) => out.take(scope.program.emitTerm(argument, scope)));
  const evidence = handout(shape, { evidence: node.operationEvidence }, { scope, out });
  const result = storage(scope.program.types.lower(node.type), { scope, out }, "perform");
  const args = node.args ?? (cap.type.source.kind === "name" ? cap.type.source.args : []);
  return out.done(invoke({ shape, code: `(${cap.expression})->${operation.slot}`, self: cap.expression, boundary: `(${cap.expression})->env.boundary`, typeArguments: args, arguments: values, evidence, result, abortOwed: node.abortOwed }, { scope, out }));
};
