import type { CEmission, CScope, CValue, Emitted, LoopTarget, ReuseToken, Term, TermOf } from "#src/target/c-block.ts";
import { address, drop, duplicate, field, frameDrops, move, reuseDrops, storage, unit, witness } from "#src/target/c-values.ts";
import { aggregateCell, handler } from "#src/target/c-handler.ts";
import { callTerm, force, perform } from "#src/target/c-call.ts";
import { closure, globalValue } from "#src/target/c-function.ts";
import { convert, literal } from "#src/target/c-convert.ts";
import { letTerm, match } from "#src/target/c-control.ts";
import { propagate, unreachable, writer } from "#src/target/c-block.ts";
import type { CType } from "#src/target/c-types.ts";
import { muLayout } from "#src/target/c-types.ts";
import { substitute } from "#src/types/substitute.ts";
import { withTerm } from "#src/target/c-with.ts";

const emitName = (node: TermOf<"name">, scope: Readonly<CScope>): Emitted => {
  const value = scope.environment.get(node.name);
  if (value === undefined) {return globalValue(node.name, scope.program.types.lower(node.type), scope);}
  const out = writer();
  return out.done(scope.captured.has(value.expression) ? duplicate(value, { scope, out }) : value);
};
const tupleSum = (node: TermOf<"tuple">, type: CType, scope: Readonly<CScope>): Emitted => {
  const out = writer();

    const tag = node.items.at(0);
    const variant = type.fields.find((member) => tag?.kind === "tag" && member.tag === tag.value);
    if (variant === undefined) {throw new Error("missing tuple sum case");}
    const value = out.take(scope.program.emitTerm(node, scope, variant.type));
    return out.done(convert(value, type, { scope, out }));

};
const tuple = (node: TermOf<"tuple">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const type = scope.program.types.lower(node.type);
  if (type.kind === "sum") {return tupleSum(node, type, scope);}
  const result = storage(type, { scope, out }, "tuple");
  for (const [index, item] of node.items.entries()) {const target = field(result, index, { scope, out }); const value = out.take(scope.program.emitTerm(item, scope, target.type)); move(target, convert(value, target.type, { scope, out }), { scope, out });}
  return out.done(result);
};
const reusePointer = (tokens: readonly ReuseToken[], layout: string): string => {
  const token = tokens.at(0);
  if (token === undefined) {return "NULL";}
  const remaining = tokens.slice(1);
  const eligible = `__builtin_choose_expr((${token.layout}) == (${layout}), &${token.expression}, NULL)`;
  return remaining.length === 0 ? eligible : `(${eligible} != NULL && ${token.expression} != NULL ? &${token.expression} : ${reusePointer(remaining, layout)})`;
};
const recursiveCell = ({ kind, value, result }: { readonly kind: "roll" | "unroll"; readonly value: CValue; readonly result: CValue }, { scope, out }: Readonly<CEmission>): void => {
  const payload = kind === "roll" ? value.type : result.type;
  const table = witness(payload, { scope, out });
  const layout = muLayout(payload);
  if (kind === "unroll" && layout !== undefined && scope.reuseLayouts.size > 0) {
    const token = scope.reuse.add({ expression: scope.program.fresh("reuse"), layout, abortLabel: scope.abortLabel });
    const eligible = [...scope.reuseLayouts].map((allocation) => `(${layout}) == (${allocation})`).join(" || ");
    out.line(`${token.expression} = __builtin_choose_expr(${eligible}, lumo_unroll_reuse(${table}, ${address(result)}, ${value.expression}), (lumo_unroll(${table}, ${address(result)}, ${value.expression}), NULL));`);
  } else if (kind === "roll") {
    const reuse = layout === undefined ? "NULL" : reusePointer(scope.reuse.tokens.toReversed(), layout);
    out.line(`${result.expression} = lumo_roll(${table}, ${address(value)}, ${reuse});`);
  } else {out.line(`lumo_unroll(${table}, ${address(result)}, ${value.expression});`);}
};
const recursive = (node: TermOf<"roll" | "unroll">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const type = scope.program.types.lower(node.type);
  const payload = node.kind === "roll" && type.source.kind === "mu" ? scope.program.types.lower(substitute(type.source.body, new Map([[type.source.name, type.source]]))) : undefined;
  const value = out.take(scope.program.emitTerm(node.value, scope, payload));
  const result = storage(type, { scope, out }, node.kind);
  recursiveCell({ kind: node.kind, value, result }, { scope, out });
  return out.done(result);
};
const bundle = (node: TermOf<"bundle">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const type = scope.program.types.lower(node.type);
  const values = type.fields.map((member) => {const entry = node.entries.find((item) => item.tag === member.tag); if (entry === undefined) {throw new Error("missing bundle entry");} return out.take(scope.program.emitTerm(entry.value, scope));});
  return out.done(aggregateCell(type, values, { scope, out }));
};
const assignJump = (node: TermOf<"jump">, target: LoopTarget, { scope, out }: Readonly<CEmission>): void => {
  const values = node.arguments.map((item) => out.take(scope.program.emitTerm(item, scope)));
  for (const [index, value] of values.entries()) {const parameter = target.parameters.at(index); if (parameter === undefined) {throw new Error("missing join parameter");} move(parameter, convert(value, parameter.type, { scope, out }), { scope, out });}

};
const jump = (node: TermOf<"jump">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const target = scope.loops.get(node.name);
  if (target === undefined) {throw new Error(`unknown C join ${node.name}`);}
  assignJump(node, target, { scope, out });
  for (const value of scope.installed.slice(target.open)) {drop(value, { scope, out });}
  reuseDrops({ scope, out }, target.reuseOpen);
  out.line(`goto ${target.label};`);
  return out.done(unit({ scope, out }));
};
const asserted = (node: TermOf<"return" | "assertValue" | "assertComput" | "name">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const type = scope.program.types.lower(node.type);
  const value = node.kind === "name" ? out.take(emitName(node, scope)) : out.take(scope.program.emitTerm(node.value, scope, type));
  return out.done(convert(value, type, { scope, out }));
};
const ownership = (node: TermOf<"dup" | "drop">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const value = out.take(scope.program.emitTerm(node.value, scope));
  if (node.kind === "dup") {return out.done(duplicate(value, { scope, out }));}
  drop(value, { scope, out });
  return out.done(unit({ scope, out }));
};
const access = (node: TermOf<"bundleAccess">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const value = out.take(scope.program.emitTerm(node.bundle, scope));
  const index = value.type.fields.findIndex((member) => member.tag === node.tag);
  const result = duplicate(field(value, index, { scope, out }), { scope, out });
  drop(value, { scope, out });
  return out.done(result);
};
const abort = (node: TermOf<"abort">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const value = out.take(scope.program.emitTerm(node.value, scope));
  const returned = scope.abortType === undefined ? value : convert(value, scope.abortType, { scope, out });
  out.line(`lumo_abort_set(boundary, ${address(returned)});`);
  frameDrops({ scope, out });
  reuseDrops({ scope, out }, 0, true);
  out.line(propagate(scope));
  return out.done(storage(scope.program.types.lower(node.type), { scope, out }));
};
const emittedControl = (node: TermOf<"call" | "force" | "perform" | "let" | "match" | "with" | "jump" | "abort">, scope: Readonly<CScope>): Emitted => {
  switch (node.kind) {
    case "call": {return callTerm(node, scope);}
    case "force": {return force(node, scope);}
    case "perform": {return perform(node, scope);}
    case "let": {return letTerm(node, scope);}
    case "match": {return match(node, scope);}
    case "with": {return withTerm(node, scope);}
    case "jump": {return jump(node, scope);}
    case "abort": {return abort(node, scope);}
    default: {return unreachable(node);}
  }
};
const emitTag = (node: TermOf<"tag">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  return out.done(literal(node.value, scope.program.types.lower(node.type), { scope, out }));
};
const emitClosure = (node: TermOf<"thunk" | "function">, scope: Readonly<CScope>): Emitted => closure({ type: scope.program.types.lower(node.type), body: node.body, parameters: node.kind === "thunk" ? [] : node.parameters, thunk: node.kind === "thunk" }, scope);
const emitProduct = (node: TermOf<"tuple" | "roll" | "unroll">, scope: Readonly<CScope>): Emitted => node.kind === "tuple" ? tuple(node, scope) : recursive(node, scope);
const emittedValue = (node: TermOf<"name" | "tag" | "tuple" | "roll" | "unroll" | "return" | "assertValue" | "assertComput" | "dup" | "drop" | "thunk" | "function" | "bundle" | "bundleAccess" | "handler">, scope: Readonly<CScope>): Emitted => {
  switch (node.kind) {
    case "name": case "return": case "assertValue": case "assertComput": {return asserted(node, scope);}
    case "tag": {return emitTag(node, scope);}
    case "tuple": case "roll": case "unroll": {return emitProduct(node, scope);}
    case "dup": case "drop": {return ownership(node, scope);}
    case "thunk": case "function": {return emitClosure(node, scope);}
    case "bundle": {return bundle(node, scope);}
    case "bundleAccess": {return access(node, scope);}
    case "handler": {return handler(node, scope);}
    default: {return unreachable(node);}
  }
};
export const emitTerm = (input: Term, scope: Readonly<CScope>, expected?: CType): Emitted => {
  const node = expected === undefined ? input : { ...input, type: expected.source };
  if (node.kind === "call" || node.kind === "force" || node.kind === "perform" || node.kind === "let" || node.kind === "match" || node.kind === "with" || node.kind === "jump" || node.kind === "abort") {return emittedControl(node, scope);}
  return emittedValue(node, scope);
};
