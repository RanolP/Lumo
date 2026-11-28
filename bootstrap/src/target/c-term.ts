import type { CScope, Emitted, Term, TermOf } from "#src/target/c-block.ts";
import type { ClauseEvidence, TypedBundleEntry } from "#src/typing/typed.ts";
import { abortResult, assigned, propagate, temporary, writer } from "#src/target/c-block.ts";
import { bundleOf, call, evidenceValue, globalClosure, globalThunk, handout, ownedEntry, tagValue, unit } from "#src/target/c-values.ts";
import { callOperands, closure } from "#src/target/c-function.ts";
import { instanceKey, requiredKey } from "#src/target/c-evidence.ts";
import { letBinding, match, withTerm } from "#src/target/c-control.ts";
import type { Cases } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";

type TermEmitter = (scope: CScope) => Emitted;

const inner = (node: TermOf<"roll" | "unroll" | "return" | "assertValue" | "assertComput">): TermEmitter => (scope) => scope.program.emitTerm(node.value, scope);

const name = (node: TermOf<"name">): TermEmitter => (scope) => {
  const local = scope.environment.get(node.name);
  if (local === undefined) {return globalThunk(node.name, scope);}
  return scope.captured?.has(local) === true ? assigned(scope, "capture", `lumo_dup(${local})`) : { lines: [], definitions: [], value: local };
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
  const evidence = out.take(handout(node, scope));
  return out.done(out.take(call({ callee, operands: [], evidence: { value: evidence, fresh: evidence !== "capabilities" }, abortOwed: node.abortOwed }, scope)));
};

const callTerm = (node: TermOf<"call">): TermEmitter => (scope) => {
  const out = writer();
  const callee = out.take(node.callee.kind === "name" ? globalClosure(node.callee.name, scope) : scope.program.emitTerm(node.callee, scope));
  const { fragment, operands } = callOperands(node, scope);
  out.append(fragment);
  const evidence = out.take(handout(node, scope));
  return out.done(out.take(call({ callee, operands, evidence: { value: evidence, fresh: evidence !== "capabilities" }, abortOwed: node.abortOwed }, scope)));
};

const performedEvidence = (node: TermOf<"perform">): string => {
  if (node.evidence === undefined) {throw new Error("internal error: a perform without a capability variable has no evidence");}
  return node.evidence;
};

// A capability bound by a with or a parameter is local; any other is looked up in the capabilities the function was called with.
const perform = (node: TermOf<"perform">): TermEmitter => (scope) => {
  const out = writer();
  const bundle = scope.environment.get(node.capability) ?? out.take(evidenceValue(performedEvidence(node), scope));
  const operation = out.take(ownedEntry(bundle, node.tag, scope));
  const operands = node.arguments.map((argument) => out.take(scope.program.emitTerm(argument, scope)));
  const evidence = out.take(handout({ evidence: node.operationEvidence, forwardsRow: node.forwardsRow }, scope));
  return out.done(out.take(call({ callee: operation, operands, evidence: { value: evidence, fresh: evidence !== "capabilities" }, abortOwed: node.abortOwed }, scope)));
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

// The bundle key a clause's effect is drawn from: its operation's own, or the with's required slot; an effect with neither is not handed.
const clauseSource = ({ key, operation, required = -1 }: ClauseEvidence): readonly (readonly [string, string])[] => {
  if (operation !== undefined) {return [[key, operation]];}
  return required < 0 ? [] : [[key, requiredKey(required)]];
};

// A clause runs on the bundle its performer hands it over the one its with resolved; each effect of its own is found under the key of the source it draws on.
const clauseEntry = (entry: TypedBundleEntry, scope: CScope): Emitted => {
  if (entry.value.kind !== "function") {throw new Error("internal error: a handler clause is a function");}
  const evidenceKeys = new Map((entry.clauseEvidence ?? []).flatMap((evidence) => clauseSource(evidence)));
  return closure({ body: entry.value.body, parameters: entry.value.parameters.map((parameter) => parameter.name), effects: entry.value.effects.filter((effect) => effect.kind !== "capability" || effect.name === undefined), evidenceKeys }, scope);
};

// A handler is a bundle of its instances, in the order its type lists them, each a bundle of its operations.
const handler = (node: TermOf<"handler">): TermEmitter => (scope) => {
  const out = writer();
  const slots = node.capabilities.map(({ entries }, index): readonly [string, string] => {
    const operations = entries.map((entry): readonly [string, string] => [entry.tag, out.take(clauseEntry(entry, scope))]);
    return [instanceKey(index), out.take(bundleOf(operations, scope))];
  });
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
  const leaving = (scope.installed ?? []).slice(target.open);
  out.line(...operands.map((operand, index) => `${target.parameters[index]} = ${operand};`), ...leaving.map((implementation) => `lumo_drop(${implementation});`), `goto ${target.label};`);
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
  thunk: (node) => (scope) => closure({ body: node.body, parameters: [], effects: [], thunk: true, ...scope.evidenceKeys === undefined ? {} : { evidenceKeys: scope.evidenceKeys } }, scope),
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
  jump,
  with: (node) => (scope) => withTerm(node, scope),
  abort,
};

const emitTerm = (node: Term, scope: CScope): Emitted => dispatch(node, terms)(scope);

export { emitTerm };
