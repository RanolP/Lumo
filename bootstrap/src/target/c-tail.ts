import type { CEmission, CScope, Term, TermOf } from "#src/target/c-block.ts";
import { bind, shapeOf } from "#src/target/c-block.ts";
import { drop, frameDrops, reuseDrops } from "#src/target/c-values.ts";
import { convert } from "#src/target/c-convert.ts";
import { evidenceValue } from "#src/target/c-evidence.ts";

const forwardsEvidence = (node: TermOf<"call">, scope: Readonly<CScope>): boolean => scope.signature.effects.every((effect) => {
  const explicit = node.capabilityArguments.find((argument) => argument.name === effect.name);
  const implicit = node.evidence.find((entry) => entry.key === effect.key);
  const value = explicit === undefined ? evidenceValue(implicit?.evidence ?? effect.key, scope) : evidenceValue(explicit.evidence, scope);
  return value.expression === `evidence->${effect.field}`;
});
const compatibleCall = (node: TermOf<"call">, scope: Readonly<CScope>): boolean => {
  const global = node.callee.kind === "name" ? scope.program.functions.get(node.callee.name) : undefined;
  return global !== undefined && shapeOf(global.type) === scope.signature && node.typeArguments.length === 0 && (node.abortOwed?.length ?? 0) === 0 && scope.result.native !== undefined && scope.signature.parameters.every((type) => type.native !== undefined) && forwardsEvidence(node, scope);
};
const tailCall = (node: TermOf<"call">, { scope, out }: Readonly<CEmission>): void => {
  const global = node.callee.kind === "name" ? scope.program.functions.get(node.callee.name) : undefined;
  if (global === undefined) {throw new Error("internal error: tail call requires a global");}
  const operands = node.arguments.map((argument, index) => {
    const type = scope.signature.parameters.at(index);
    if (type === undefined) {throw new Error("internal error: missing tail argument type");}
    const value = out.take(scope.program.emitTerm(argument, scope, type));
    return convert(value, type, { scope, out }).expression;
  });
  frameDrops({ scope, out });
  reuseDrops({ scope, out });
  out.line(`LUMO_MUSTTAIL return ${global.name}(${["evidence", "NULL", "NULL", ...operands].join(", ")});`);
};
const tailLet = (node: TermOf<"let">, { scope, out }: Readonly<CEmission>, next: (node: Term, context: Readonly<CEmission>) => void): void => {
  const value = out.take(scope.program.emitTerm(node.value, scope));
  if (node.name === "_") {drop(value, { scope, out });}
  next(node.body, { scope: node.name === "_" ? scope : bind(scope, node.name, value), out });
};
export const canTail = (node: Term, scope: Readonly<CScope>): boolean => {
  if (node.kind === "assertComput") {return canTail(node.value, scope);}
  if (node.kind === "let") {return canTail(node.body, scope);}
  return node.kind === "call" && compatibleCall(node, scope);
};
export const emitTail = (node: Term, { scope, out }: Readonly<CEmission>): void => {
  if (node.kind === "assertComput") {emitTail(node.value, { scope, out }); return;}
  if (node.kind === "let") {tailLet(node, { scope, out }, emitTail); return;}
  if (node.kind === "call") {tailCall(node, { scope, out }); return;}
  throw new Error("internal error: invalid tail form");
};
