import type { Binding, CScope, Emitted, Fragment, LoopTarget, TermOf } from "#src/target/c-block.ts";
import type { TypedMatchCase, TypedWithHandler, TypedWithJoin } from "#src/typing/typed.ts";
import { abortResult, bind, dropOwed, propagate, temporary, writer } from "#src/target/c-block.ts";
import { bindPattern, patternCondition } from "#src/target/c-pattern.ts";
import { borrowSlot, borrowedEntry, bundleOf, evidenceValue } from "#src/target/c-values.ts";
import { handlersOf, joinsOf } from "#src/with-entries.ts";
import { instanceKey, requiredKey } from "#src/target/c-evidence.ts";

// The matched value and the variable every branch assigns its result to.
interface MatchSubject { readonly value: string; readonly result: string }

// A let evaluates its value, then releases it when bound to `_` or binds it for the body.
const letBinding = (node: TermOf<"let">, scope: CScope): Binding => {
  const out = writer();
  const value = out.take(scope.program.emitTerm(node.value, scope));
  if (node.name === "_") {
    out.line(`lumo_drop(${value});`);
    return { fragment: out.fragment(), scope };
  }
  return { fragment: out.fragment(), scope: bind(scope, node.name, value) };
};

const matchBranch = (matchCase: TypedMatchCase, subject: MatchSubject, scope: CScope): Fragment => {
  const out = writer();
  const bound = bindPattern(matchCase.pattern, subject.value, scope);
  out.append(bound.fragment);
  const branch = out.take(scope.program.emitTerm(matchCase.body, bound.scope));
  out.line(`${subject.result} = ${branch};`);
  return out.fragment();
};

const match = (node: TermOf<"match">, scope: CScope): Emitted => {
  const out = writer();
  const value = out.take(scope.program.emitTerm(node.value, scope));
  const result = out.take(temporary(scope, "match"));
  for (const [index, matchCase] of node.cases.entries()) {
    out.line(`${index === 0 ? "if" : "else if"} (${patternCondition(matchCase.pattern, value, scope.program)}) {`);
    out.append(matchBranch(matchCase, { value, result }, scope), "  ");
    out.line("}");
  }
  out.line("else { assert(!\"non-exhaustive LTIR match\"); }");
  return out.done(result);
};

// The block's joins: each has a label its jumps go to and the variables its jumps assign.
const joinTargets = (node: TermOf<"with">, scope: CScope, open: number): { readonly targets: readonly LoopTarget[]; readonly fragment: Fragment } => {
  const out = writer();
  const targets = joinsOf(node.entries).map((join): LoopTarget => ({ label: scope.program.fresh("join_label"), parameters: join.parameters.map(() => scope.program.fresh("join_parameter")), open }));
  for (const target of targets) {out.line(...target.parameters.map((parameter) => `LumoValue ${parameter} = 0;`));}
  return { targets, fragment: out.fragment() };
};

// The handler's clauses are bound to the evidence of its required effects, handed over positionally.
// Every handler of a block is imprisoned in the block's scope, so a slot that names another handler of the block borrows it: it starts empty and is filled once every handler is installed, owning nothing, since the block owns all its handlers and releases them at its exit.
interface Borrowed { readonly tag: string; readonly id: string }

const requiredBundle = (node: TypedWithHandler, siblings: readonly string[], scope: CScope): Emitted & { readonly borrowed: readonly Borrowed[] } => {
  const out = writer();
  const slots = node.required.map((id, index): readonly [string, string] => [requiredKey(index), siblings.includes(id) ? "0" : `lumo_dup(${out.take(evidenceValue(id, scope))})`]);
  const borrowed = node.required.flatMap((id, index) => siblings.includes(id) ? [{ tag: requiredKey(index), id }] : []);
  return { ...out.done(out.take(bundleOf(slots, scope))), borrowed };
};

const valueOf = (scope: CScope, name: string): string => {
  const value = scope.environment.get(name);
  if (value === undefined) {throw new Error(`internal error: unbound '${name}' in C emitter`);}
  return value;
};

// Each installed instance is found by its evidence id; a capability variable stands for one of them.
const bindInstances = (node: TypedWithHandler, implementation: string, scope: CScope): Binding => {
  const out = writer();
  let current = scope;
  for (const [index, id] of node.instances.entries()) {
    const instance = out.take(borrowedEntry(implementation, instanceKey(index), scope));
    current = bind(current, `evidence:${id}`, instance);
  }
  for (const binding of node.bindings) {current = bind(current, binding.name, valueOf(current, `evidence:${binding.evidence}`));}
  return { fragment: out.fragment(), scope: current };
};

// The handler is installed under the block's boundary, bound to its required evidence; it sees the caps of the handlers before it.
interface Installed { readonly fragment: Fragment; readonly implementation: string; readonly scope: CScope; readonly required: string; readonly borrowed: readonly Borrowed[] }

interface Installation { readonly boundary: string; readonly siblings: readonly string[]; readonly implementation: string; readonly required: string }

const installHandler = (node: TypedWithHandler, scene: Installation, scope: CScope): Installed => {
  const out = writer();
  const handler = out.take(scope.program.emitTerm(node.handler, scope));
  const requirement = requiredBundle(node, scene.siblings, scope);
  const bundle = out.take(requirement);
  const { implementation, required } = scene;
  out.line(`${required} = ${bundle};`, `${implementation} = lumo_handler_install(${handler}, ${scene.boundary}, ${required});`, `lumo_drop(${handler});`);
  const bound = bindInstances(node, implementation, scope);
  out.append(bound.fragment);
  return { fragment: out.fragment(), implementation, scope: bound.scope, required, borrowed: requirement.borrowed };
};

// The C names a block allocates: its boundary, the installed implementation of each handler, the result, and the labels of its abort catch and its end.
interface WithNames { readonly boundary: string; readonly implementations: readonly string[]; readonly result: string; readonly caught: string; readonly done: string }
// The block's two scopes: the one outside it, which an abort leaves to, and the one inside it, where an abort lands here.
interface WithScopes { readonly outer: CScope; readonly inner: CScope }

// An abort to this block's boundary ends the whole block with the aborted value; any other abort releases the owed names and the handlers, then propagates.
const abortCatch = (node: TermOf<"with">, names: WithNames, scopes: WithScopes): readonly string[] => [
  `${names.caught}:;`,
  `if (${abortResult}.boundary == ${names.boundary}) { ${names.result} = ${abortResult}.value; goto ${names.done}; }`,
  ...dropOwed(node.abortOwed, scopes.inner, ""),
  ...names.implementations.map((implementation) => `lumo_drop(${implementation});`),
  propagate(scopes.outer, ""),
  `${names.done}:;`,
];

interface JoinCase { readonly join: TypedWithJoin; readonly target: LoopTarget }

// A join runs under its label, with its parameters bound to the variables its jumps assign, and ends the block with its result.
const joinCase = ({ join, target }: JoinCase, names: WithNames, scope: CScope): Fragment => {
  const out = writer();
  const environment = new Map([...scope.environment, ...join.parameters.map(({ name }, position): readonly [string, string] => [name, target.parameters[position]])]);
  out.line(`${target.label}:;`);
  const joinBody = out.take(scope.program.emitTerm(join.joinBody, { ...scope, environment }));
  out.line(`${names.result} = ${joinBody};`, `goto ${names.done};`);
  return out.fragment();
};

const joinCases = (cases: readonly JoinCase[], names: WithNames, scope: CScope): Fragment => {
  const out = writer();
  for (const joinFor of cases) {out.append(joinCase(joinFor, names, scope));}
  return out.fragment();
};

// The block's joins, declared ahead of the body: their cases, and the loops a jump finds them by.
const blockJoins = (node: TermOf<"with">, scope: CScope, open: number): { readonly fragment: Fragment; readonly cases: readonly JoinCase[]; readonly loops: CScope["loops"] } => {
  const declared = joinTargets(node, scope, open);
  const cases = joinsOf(node.entries).map((join, index): JoinCase => ({ join, target: declared.targets[index] }));
  const loops = new Map([...scope.loops, ...cases.map(({ join, target }): readonly [string, LoopTarget] => [join.name, target])]);
  return { fragment: declared.fragment, cases, loops };
};

// The body runs first; each join follows under its label, and every path ends at the block's end with the result.
const blockBody = (node: TermOf<"with">, names: WithNames, outer: CScope): Fragment => {
  const out = writer();
  const within: CScope = { ...outer, installed: [...outer.installed ?? [], ...names.implementations] };
  const joins = blockJoins(node, within, within.installed?.length ?? 0);
  out.append(joins.fragment);
  const inner: CScope = { ...within, abortLabel: names.caught, loops: joins.loops };
  const body = out.take(outer.program.emitTerm(node.body, inner));
  out.line(`${names.result} = ${body};`, `goto ${names.done};`);
  out.append(joinCases(joins.cases, names, inner));
  out.line(...abortCatch(node, names, { outer, inner }));
  return out.fragment();
};

// Once every handler is installed, the slots that name a sibling are filled with it.
const borrowSiblings = (installs: readonly Installed[], scope: CScope): Fragment => {
  const out = writer();
  for (const { required, borrowed } of installs) {
    for (const slot of borrowed) {
      const value = out.take(evidenceValue(slot.id, scope));
      out.line(borrowSlot(required, { tag: slot.tag, value }, scope));
    }
  }
  return out.fragment();
};

// The handlers install in written order under one boundary, each seeing the caps of the ones before it.
// An abort while one installs lands at the block's catch, which releases the ones installed so far, so every implementation and required bundle is declared empty first.
const installInOrder = (node: TermOf<"with">, boundary: string, scope: CScope): { readonly installs: readonly Installed[]; readonly scope: CScope; readonly declared: Fragment } => {
  const siblings = handlersOf(node.entries).flatMap((entry) => entry.instances);
  const declarations = writer();
  const slots = handlersOf(node.entries).map(() => ({ implementation: declarations.take(temporary(scope, "handler")), required: declarations.take(temporary(scope, "required")) }));
  const installs: Installed[] = [];
  let current = scope;
  for (const [index, entry] of handlersOf(node.entries).entries()) {
    const installed = installHandler(entry, { boundary, siblings, ...slots[index] }, current);
    installs.push(installed);
    current = installed.scope;
  }
  return { installs, scope: current, declared: declarations.fragment() };
};

const installHandlers = (node: TermOf<"with">, boundary: string, scope: CScope): { readonly fragment: Fragment; readonly implementations: readonly string[]; readonly scope: CScope } => {
  const out = writer();
  const { installs, scope: current, declared } = installInOrder(node, boundary, scope);
  out.append(declared);
  for (const { fragment } of installs) {out.append(fragment);}
  out.append(borrowSiblings(installs, current));
  out.line(...installs.flatMap(({ required }) => [`lumo_drop(${required});`, `${required} = 0;`]));
  return { fragment: out.fragment(), implementations: installs.flatMap(({ implementation, required }) => [implementation, required]), scope: current };
};

// The boundary, the handlers installed under it, and the names the block's body and catch use.
const openBlock = (node: TermOf<"with">, scope: CScope): { readonly fragment: Fragment; readonly names: WithNames; readonly scope: CScope } => {
  const out = writer();
  const boundary = scope.program.fresh("boundary");
  const labels = { caught: scope.program.fresh("with_abort"), done: scope.program.fresh("with_done") };
  out.line(`size_t ${boundary} = lumo_boundary();`);
  const result = out.take(temporary(scope, "with"));
  const installed = installHandlers(node, boundary, { ...scope, abortLabel: labels.caught });
  out.append(installed.fragment);
  return { fragment: out.fragment(), names: { boundary, implementations: installed.implementations, result, ...labels }, scope: { ...installed.scope, abortLabel: scope.abortLabel } };
};

const withTerm = (node: TermOf<"with">, scope: CScope): Emitted => {
  const out = writer();
  const { fragment, names, scope: inside } = openBlock(node, scope);
  out.append(fragment);
  out.line("{");
  out.append(blockBody(node, names, inside), "  ");
  out.line("}", ...names.implementations.map((implementation) => `lumo_drop(${implementation});`));
  return out.done(names.result);
};

export { letBinding, match, withTerm };
