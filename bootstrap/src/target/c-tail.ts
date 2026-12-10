import type { CEmission, CScope, CValue, Emitted, FunctionInfo, TailContext, Term, TermOf } from "#src/target/c-block.ts";
import { address, drop, field, frameDrops, reuseDrops, storage } from "#src/target/c-values.ts";
import { bind, shapeOf, writer } from "#src/target/c-block.ts";
import { contextSites, lastOf, loopName } from "#src/lowering/tail-loops.ts";
import type { ContextSite } from "#src/lowering/tail-loops.ts";
import { convert } from "#src/target/c-convert.ts";
import { evidenceValue } from "#src/target/c-evidence.ts";
import { substitute } from "#src/types/substitute.ts";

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
const canTail = (node: Term, scope: Readonly<CScope>): boolean => {
  if (node.kind === "assertComput") {return canTail(node.value, scope);}
  if (node.kind === "let") {return canTail(node.body, scope);}
  return node.kind === "call" && compatibleCall(node, scope);
};
const emitTail = (node: Term, { scope, out }: Readonly<CEmission>): void => {
  if (node.kind === "assertComput") {emitTail(node.value, { scope, out }); return;}
  if (node.kind === "let") {tailLet(node, { scope, out }, emitTail); return;}
  if (node.kind === "call") {tailCall(node, { scope, out }); return;}
  throw new Error("internal error: invalid tail form");
};

// The slot a context site left in the cell it rolled: the field of the tuple the cell holds, inside its variant of a sum.
const holeSlot = (cell: CValue, site: ContextSite, { scope, out }: Readonly<CEmission>): CValue => {
  const { source } = cell.type;
  if (source.kind !== "mu") {throw new Error("internal error: a context site rolls no mu cell");}
  const payload = scope.program.types.lower(substitute(source.body, new Map([[source.name, source]])));
  const pointer = `lumo_capture((const LumoEnv *)(${cell.expression}), 0)`;
  const held: CValue = { expression: payload.native === undefined ? pointer : `(*(${payload.native} *)${pointer})`, type: payload };
  const variant = payload.kind === "sum" ? field(held, payload.fields.findIndex((member) => member.tag === site.tag), { scope, out }) : held;
  return field(variant, site.hole, { scope, out });
};
// The cell a context site rolls with its hole empty, and the hole's slot in it.
const holedCell = (node: TermOf<"let">, site: ContextSite, { scope, out }: Readonly<CEmission>): { readonly cell: CValue; readonly slot: CValue } => {
  const { result } = scope;
  const hole = storage(result, { scope, out }, "hole");
  const cell = out.take(scope.program.emitTerm(node.body, bind(scope, node.name, hole), result));
  const slot = holeSlot(cell, site, { scope, out });
  if (slot.type.native !== result.native) {throw new Error(`internal error: a context hole of ${slot.type.key} for a result of ${result.key}`);}
  return { cell, slot };
};
// A context site stores its cell in the current hole, makes the cell's slot the next hole and jumps to the next round
// With the self call's arguments.
const contextJump = (node: TermOf<"let">, site: ContextSite, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const { context, result } = scope;
  if (context === undefined || node.value.kind !== "call") {throw new Error("internal error: a context site outside its function");}
  const { cell, slot } = holedCell(node, site, { scope, out });
  out.line(`*(${result.native ?? ""} *)${context.hole} = ${cell.expression};`, `${context.hole} = ${address(slot)};`);
  const jump: TermOf<"jump"> = { kind: "jump", loc: node.loc, name: loopName, arguments: node.value.arguments, type: node.type };
  return out.done(out.take(scope.program.emitTerm(jump, scope)));
};
/**
 * Emits a let in a function with context sites when it holds one; lets before its self call float out ahead of it,
 * since their binders never shadow a name the cell uses.
 * @param {TermOf<"let">} node The let.
 * @param {Readonly<CScope>} scope The scope.
 * @param {(node: TermOf<"let">, scope: Readonly<CScope>) => Emitted} emitLet Emits a let.
 * @returns {Emitted | undefined} The emitted site, or undefined when the let holds none.
 */
const contextLet = (node: TermOf<"let">, scope: Readonly<CScope>, emitLet: (node: TermOf<"let">, scope: Readonly<CScope>) => Emitted): Emitted | undefined => {
  const site = scope.context?.sites.get(lastOf(node.value));
  if (site === undefined) {return undefined;}
  return node.value.kind === "let" ? emitLet({ ...node.value, body: { ...node, value: node.value.body }, type: node.type }, scope) : contextJump(node, site, scope);
};
// The result starts as the root of the cells context sites build, and the value the last round returns fills the
// Last hole. The root sits in the frame, so an abort drops the cells built so far.
const contextBody = (body: Term, sites: TailContext["sites"], { scope, out }: Readonly<CEmission>): void => {
  const native = scope.result.native ?? "";
  const [root, hole] = [scope.program.fresh("context_root"), scope.program.fresh("context_hole")];
  out.line(`${native} ${root} = {0};`, `void *${hole} = &${root};`);
  const inner: Readonly<CScope> = { ...scope, frame: [...scope.frame, { expression: root, type: scope.result }], context: { sites, hole } };
  const value = convert(out.take(scope.program.emitTerm(body, inner, scope.result)), scope.result, { scope: inner, out });
  out.line(`*(${native} *)${hole} = ${value.expression};`);
  frameDrops({ scope, out });
  reuseDrops({ scope, out });
  out.line(`return ${root};`);
};
/**
 * Emits a global function's body when it fills constructor contexts in place or ends in a C tail call.
 * @param {FunctionInfo["declaration"]} declaration The function.
 * @param {Readonly<CEmission>} emission The function's scope and writer.
 * @returns {boolean} Whether it emitted the body; when not, nothing was emitted.
 */
const emitGlobalBody = ({ body, ...self }: FunctionInfo["declaration"], { scope, out }: Readonly<CEmission>): boolean => {
  const sites = contextSites(body, self);
  if (sites.size > 0 && scope.result.native !== undefined) {
    contextBody(body, sites, { scope, out });
    return true;
  }
  if (!canTail(body, scope)) {return false;}
  emitTail(body, { scope, out });
  return true;
};

export { contextLet, emitGlobalBody };
