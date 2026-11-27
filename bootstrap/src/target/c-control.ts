import type { Binding, CScope, Emitted, Fragment, LoopTarget, TermOf } from "#src/target/c-block.ts";
import { abortResult, bind, dropOwed, propagate, temporary, writer } from "#src/target/c-block.ts";
import { bindPattern, patternCondition } from "#src/target/c-pattern.ts";
import type { TypedMatchCase } from "#src/typing/typed.ts";
import { borrowedEntry } from "#src/target/c-values.ts";

// The matched value and the variable every branch assigns its result to.
interface MatchSubject { readonly value: string; readonly result: string }
// The variables a join declares before its body runs: its result, the label after it, and the jump target its body may jump to.
interface JoinFrame { readonly fragment: Fragment; readonly result: string; readonly done: string; readonly target: LoopTarget }
// The C names a with allocates: the handler value, the installed boundary, the handler's implementation, the overlaid capabilities, the result, and the labels of its abort catch and its end.
interface WithNames { readonly handler: string; readonly boundary: string; readonly implementation: string; readonly installed: string; readonly result: string; readonly caught: string; readonly done: string }
interface WithFrame { readonly fragment: Fragment; readonly names: WithNames }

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

const joinFrame = (node: TermOf<"join">, scope: CScope): JoinFrame => {
  const out = writer();
  const result = out.take(temporary(scope, "join"));
  const label = scope.program.fresh("join_label");
  const done = scope.program.fresh("join_done");
  const parameters = node.parameters.map(() => scope.program.fresh("join_parameter"));
  out.line(...parameters.map((parameter) => `LumoValue ${parameter} = 0;`));
  return { fragment: out.fragment(), result, done, target: { label, parameters } };
};

// The body runs first; a jump assigns the parameters and goes back to the join point's label.
const join = (node: TermOf<"join">, scope: CScope): Emitted => {
  const out = writer();
  const frame = joinFrame(node, scope);
  out.append(frame.fragment);
  const loops = new Map([...scope.loops, [node.name, frame.target]]);
  const body = out.take(scope.program.emitTerm(node.body, { ...scope, loops }));
  out.line(`${frame.result} = ${body};`, `goto ${frame.done};`, `${frame.target.label}:;`);
  const environment = new Map([...scope.environment, ...node.parameters.map(({ name }, index): readonly [string, string] => [name, frame.target.parameters[index]])]);
  const joinBody = out.take(scope.program.emitTerm(node.joinBody, { ...scope, environment, loops }));
  out.line(`${frame.result} = ${joinBody};`, `${frame.done}:;`);
  return out.done(frame.result);
};

const withFrame = (node: TermOf<"with">, scope: CScope): WithFrame => {
  const out = writer();
  const handler = out.take(scope.program.emitTerm(node.handler, scope));
  const boundary = scope.program.fresh("boundary");
  const implementation = out.take(temporary(scope, "handler"));
  const installed = out.take(temporary(scope, "capabilities"));
  const result = out.take(temporary(scope, "with"));
  const caught = scope.program.fresh("with_abort");
  const done = scope.program.fresh("with_done");
  return { fragment: out.fragment(), names: { handler, boundary, implementation, installed, result, caught, done } };
};

// The handler is installed under a fresh boundary and overlaid on the outer capabilities; the overlay keeps what it needs of both.
const installHandler = (names: WithNames): string[] => [
  `size_t ${names.boundary} = lumo_boundary();`,
  `${names.implementation} = lumo_handler_install(${names.handler}, ${names.boundary}, capabilities);`,
  `${names.installed} = lumo_bundle_overlay(capabilities, ${names.implementation});`,
  `lumo_drop(${names.implementation});`,
  `lumo_drop(${names.handler});`,
];

const bindCapabilities = (node: TermOf<"with">, names: WithNames, scope: CScope): Binding => {
  const out = writer();
  let current = scope;
  for (const binding of node.bindings) {current = bind(current, binding.name, out.take(borrowedEntry(names.installed, binding.capability, scope)));}
  return { fragment: out.fragment(), scope: current };
};

// An abort to this with's boundary ends the body with the aborted value; any other abort releases the owed names and the overlay, then propagates.
const withBody = (node: TermOf<"with">, names: WithNames, scope: CScope): Fragment => {
  const inner: CScope = { ...scope, abortLabel: names.caught };
  const out = writer();
  const body = out.take(scope.program.emitTerm(node.body, inner));
  out.line(
    `${names.result} = ${body};`,
    `goto ${names.done};`,
    `${names.caught}:;`,
    `if (${abortResult}.boundary == ${names.boundary}) { ${names.result} = ${abortResult}.value; goto ${names.done}; }`,
    ...dropOwed(node.abortOwed, inner, ""),
    `lumo_drop(${names.installed}); ${propagate(scope, "")}`,
    `${names.done}:;`,
  );
  return out.fragment();
};

const withTerm = (node: TermOf<"with">, scope: CScope): Emitted => {
  const out = writer();
  const { fragment, names } = withFrame(node, scope);
  out.append(fragment);
  out.line(...installHandler(names));
  const bound = bindCapabilities(node, names, scope);
  out.append(bound.fragment);
  out.line("{", `  LumoValue capabilities = ${names.installed};`);
  out.append(withBody(node, names, bound.scope), "  ");
  out.line("}", `lumo_drop(${names.installed});`);
  return out.done(names.result);
};

export { join, letBinding, match, withTerm };
