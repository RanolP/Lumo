import type { CScope, Emitted, Term, TermOf } from "#src/target/c-block.ts";
import { abortResult, propagate, temporary, writer } from "#src/target/c-block.ts";
import { borrowedEntry, bundleOf, call, globalClosure, globalThunk, ownedEntry, tagValue, unit } from "#src/target/c-values.ts";
import { callOperands, closure } from "#src/target/c-function.ts";
import { join, letBinding, match, withTerm } from "#src/target/c-control.ts";
import type { Cases } from "#src/syntax.ts";
import type { TypedBundleEntry } from "#src/typing/typed.ts";
import { dispatch } from "#src/syntax.ts";

type TermEmitter = (scope: CScope) => Emitted;

const inner = (node: TermOf<"roll" | "unroll" | "return" | "assertValue" | "assertComput">): TermEmitter => (scope) => scope.program.emitTerm(node.value, scope);

const name = (node: TermOf<"name">): TermEmitter => (scope) => {
  const local = scope.environment.get(node.name);
  return local === undefined ? globalThunk(node.name, scope) : { lines: [], definitions: [], value: local };
};

const tuple = (node: TermOf<"tuple">): TermEmitter => (scope) => {
  const out = writer();
  const items = node.items.map((item, index) => out.take(index === 0 && item.kind === "tag" ? tagValue(item.value, "tag", scope) : scope.program.emitTerm(item, scope)));
  const result = out.take(temporary(scope, "tuple"));
  const array = scope.program.fresh("items");
  out.line(`LumoValue ${array}[] = {${items.join(", ")}};`, `${result} = lumo_tuple(${items.length}, ${array});`);
  return out.done(result);
};

const dup = (node: TermOf<"dup">): TermEmitter => (scope) => {
  const out = writer();
  const value = out.take(scope.program.emitTerm(node.value, scope));
  const result = out.take(temporary(scope, "duplicate"));
  out.line(`${result} = lumo_dup(${value});`);
  return out.done(result);
};

const drop = (node: TermOf<"drop">): TermEmitter => (scope) => {
  const out = writer();
  out.line(`lumo_drop(${out.take(scope.program.emitTerm(node.value, scope))});`);
  return out.done(out.take(unit(scope)));
};

const force = (node: TermOf<"force">): TermEmitter => (scope) => {
  const out = writer();
  const callee = out.take(scope.program.emitTerm(node.value, scope));
  return out.done(out.take(call({ callee, operands: [], abortOwed: node.abortOwed }, scope)));
};

const callTerm = (node: TermOf<"call">): TermEmitter => (scope) => {
  const out = writer();
  const callee = out.take(node.callee.kind === "name" ? globalClosure(node.callee.name, scope) : scope.program.emitTerm(node.callee, scope));
  const { fragment, operands } = callOperands(node, scope);
  out.append(fragment);
  return out.done(out.take(call({ callee, operands, abortOwed: node.abortOwed }, scope)));
};

// A capability bound by a with or a parameter is local; any other is looked up in the capabilities the function was called with.
const perform = (node: TermOf<"perform">): TermEmitter => (scope) => {
  const out = writer();
  const bundle = scope.environment.get(node.capability) ?? out.take(borrowedEntry("capabilities", node.slot ?? node.capability, scope));
  const operation = out.take(ownedEntry(bundle, node.tag, scope));
  const operands = node.arguments.map((argument) => out.take(scope.program.emitTerm(argument, scope)));
  return out.done(out.take(call({ callee: operation, operands, abortOwed: node.abortOwed }, scope)));
};

const bundleAccess = (node: TermOf<"bundleAccess">): TermEmitter => (scope) => {
  const out = writer();
  const bundle = out.take(scope.program.emitTerm(node.bundle, scope));
  const result = out.take(ownedEntry(bundle, node.tag, scope));
  out.line(`lumo_drop(${bundle});`);
  return out.done(result);
};

const bundleEntries = (entries: readonly TypedBundleEntry[], scope: CScope): Emitted => {
  const out = writer();
  const slots = entries.map((entry): readonly [string, string] => [entry.tag, out.take(scope.program.emitTerm(entry.value, scope))]);
  return out.done(out.take(bundleOf(slots, scope)));
};

// A handler is a bundle of capabilities, each a bundle of its operations.
const handler = (node: TermOf<"handler">): TermEmitter => (scope) => {
  const out = writer();
  const slots = node.capabilities.map(({ slot, entries }): readonly [string, string] => [slot, out.take(bundleEntries(entries, scope))]);
  return out.done(out.take(bundleOf(slots, scope)));
};

const letTerm = (node: TermOf<"let">): TermEmitter => (scope) => {
  const out = writer();
  const bound = letBinding(node, scope);
  out.append(bound.fragment);
  return out.done(out.take(scope.program.emitTerm(node.body, bound.scope)));
};

const jump = (node: TermOf<"jump">): TermEmitter => (scope) => {
  const target = scope.loops.get(node.name);
  if (target === undefined) {throw new Error(`internal error: unknown join '${node.name}'`);}
  const out = writer();
  const operands = node.arguments.map((argument) => out.take(scope.program.emitTerm(argument, scope)));
  out.line(...operands.map((operand, index) => `${target.parameters[index]} = ${operand};`), `goto ${target.label};`);
  return out.done("0");
};

const abort = (node: TermOf<"abort">): TermEmitter => (scope) => {
  const out = writer();
  const value = out.take(scope.program.emitTerm(node.value, scope));
  out.line(`${abortResult} = LUMO_ABORT(boundary, ${value});`, propagate(scope, ""));
  return out.done("0");
};

const terms: Cases<Term, TermEmitter> = {
  name,
  tag: (node) => (scope) => tagValue(node.value, "string", scope),
  tuple,
  thunk: (node) => (scope) => closure({ body: node.body, parameters: [], effects: [] }, scope),
  roll: inner,
  unroll: inner,
  assertValue: inner,
  return: inner,
  assertComput: inner,
  dup,
  drop,
  force,
  call: callTerm,
  perform,
  bundleAccess,
  bundle: (node) => (scope) => bundleEntries(node.entries, scope),
  function: (node) => (scope) => closure({ body: node.body, parameters: node.parameters.map((parameter) => parameter.name), effects: node.effects }, scope),
  handler,
  let: letTerm,
  match: (node) => (scope) => match(node, scope),
  join: (node) => (scope) => join(node, scope),
  jump,
  with: (node) => (scope) => withTerm(node, scope),
  abort,
};

const emitTerm = (node: Term, scope: CScope): Emitted => dispatch(node, terms)(scope);

export { emitTerm };
