import type { CProgram, CScope, Emitted, Fragment, Term, TermOf } from "#src/target/c-block.ts";
import { abortResult, frameDrops, functionHead, sequence, temporary, writer } from "#src/target/c-block.ts";
import { evidenceValue, globalFunction, handsOver } from "#src/target/c-values.ts";
import type { EffectReference } from "#src/syntax.ts";
import { freeReferences } from "#src/scope/traverse.ts";
import { letBinding } from "#src/target/c-control.ts";

// A closure literal: the body it runs and the names its arguments bind, named capabilities first.
interface ClosureCode { readonly body: Term; readonly parameters: readonly string[]; readonly effects: readonly EffectReference[]; readonly evidenceKeys?: Readonly<ReadonlyMap<string, string>>; readonly thunk?: boolean }
// One C function: its name, its body, the C variables its captures and its argv entries load into and the C variable of every name in its body's scope.
// Only a global function's body ends in a C tail call.
interface FunctionCode {
  readonly name: string;
  readonly body: Term;
  readonly captures: readonly string[];
  readonly parameters: readonly string[];
  readonly environment: Readonly<ReadonlyMap<string, string>>;
  readonly tailCalls: boolean;
  // The C variables of the computation parameters this function owns.
  readonly owned?: readonly string[];
  readonly evidenceKeys?: Readonly<ReadonlyMap<string, string>>;
  // The bundle of the function that made a thunk is its last capture, and the thunk reads it in place of the bundle it is forced with.
  readonly bundled?: boolean;
}
// A C function definition and the closure definitions its body needs ahead of it.
interface CompiledFunction { readonly definition: string; readonly nested: readonly string[] }
// A name the closure captures: its C value where the closure is built, and the variable its code loads it into.
// A capability is held by the bundle it was taken from, so a closure that captures one holds a duplicate of its own.
interface Capture { readonly name: string; readonly outer: string; readonly inner: string; readonly borrowed: boolean }
// The statements that evaluate a call's arguments, and the C values passed: capability arguments, then value arguments.
interface CallOperands { readonly fragment: Fragment; readonly operands: readonly string[] }

const capabilityNames = (effects: readonly EffectReference[]): string[] => effects.flatMap((effect) => effect.name === undefined ? [] : [effect.name]);

// A C function receives its arguments in argv, in the order the names are given.
const argumentBindings = (names: readonly string[]): (readonly [string, string])[] => names.map((name, index): readonly [string, string] => [name, `argv[${index}]`]);

const callOperands = (node: TermOf<"call">, scope: CScope): CallOperands => {
  const out = writer();
  const capabilities = node.capabilityArguments.filter(({ parameter }) => parameter).map(({ capability, evidence }) => scope.environment.get(capability) ?? out.take(evidenceValue(evidence, scope)));
  const values = node.arguments.map((argument) => out.take(scope.program.emitTerm(argument, scope)));
  return { fragment: out.fragment(), operands: [...capabilities, ...values] };
};

const canTail = (node: Term, program: CProgram): boolean => {
  if (node.kind === "assertComput") {return canTail(node.value, program);}
  if (node.kind === "let") {return canTail(node.body, program);}
  return node.kind === "return" || node.kind === "call" && node.callee.kind === "name" && program.functions.has(node.callee.name) && handsOver(node.evidence);
};

// A musttail call releases the caller's frame before the callee runs, so its arguments go in this file-level array instead of a local one.
// A global function copies its argv into locals on entry, before anything can write the array again.
const tailArguments = "lumo_tail_argv";

const tailCall = (node: TermOf<"call">, callee: string, scope: CScope): Fragment => {
  const out = writer();
  const { fragment, operands } = callOperands(node, scope);
  out.append(fragment);
  out.line(...operands.map((operand, index) => `${tailArguments}[${index}] = ${operand};`), ...frameDrops(scope), `LUMO_MUSTTAIL return ${callee}(capabilities, NULL, 0, ${operands.length}, ${tailArguments});`);
  return out.fragment();
};

const tailReturn = (node: TermOf<"return">, scope: CScope): Fragment => {
  const out = writer();
  const value = out.take(scope.program.emitTerm(node.value, scope));
  out.line(...frameDrops(scope), `return LUMO_NORMAL(${value});`);
  return out.fragment();
};

// Emits a term that canTail accepted, ending every path in a C return.
const tail = (node: Term, scope: CScope): Fragment => {
  if (node.kind === "assertComput") {return tail(node.value, scope);}
  if (node.kind === "return") {return tailReturn(node, scope);}
  if (node.kind === "let") {
    const bound = letBinding(node, scope);
    return sequence(bound.fragment, tail(node.body, bound.scope));
  }
  if (node.kind === "call" && node.callee.kind === "name") {return tailCall(node, globalFunction(node.callee.name, scope.program), scope);}
  throw new Error(`internal error: '${node.kind}' is not in C tail form`);
};

// Every C function loads its captures and its parameters and declares the variable an abort passes through.
const prologue = (code: FunctionCode): string[] => [
  "(void)argc;",
  ...code.captures.map((capture, index) => `LumoValue ${capture} = captures[${index}];`),
  ...code.captures.length === 0 ? ["(void)captures;"] : [],
  ...code.bundled === true ? [`capabilities = captures[${code.captures.length}];`] : [],
  ...code.parameters.map((parameter, index) => `LumoValue ${parameter} = argv[${index}];`),
  `LumoResult ${abortResult} = LUMO_NORMAL(0);`,
];

const functionCode = (code: FunctionCode, program: CProgram): CompiledFunction => {
  const scope: CScope = { program, environment: code.environment, loops: new Map(), captured: new Set([...code.captures, ...code.owned ?? []]), frame: code.owned ?? [], ...code.evidenceKeys === undefined ? {} : { evidenceKeys: code.evidenceKeys } };
  const out = writer();
  out.line(...prologue(code));
  if (code.tailCalls && canTail(code.body, program)) {out.append(tail(code.body, scope));}
  else {
    const value = out.take(program.emitTerm(code.body, scope));
    out.line(...frameDrops(scope), `return LUMO_NORMAL(${value});`);
  }
  const { lines, definitions } = out.fragment();
  return { definition: `${functionHead(code.name)} {\n${lines.map((line) => `  ${line}`).join("\n")}\n}`, nested: definitions };
};

// The free names a closure body uses from the enclosing scope, each with its C value there and the capture variable it loads into; global functions and joins are not captured.
const capturedNames = (code: ClosureCode, scope: CScope): Capture[] => {
  const references = freeReferences(code.body, { values: code.parameters, capabilities: capabilityNames(code.effects) });
  const captured = references.filter((reference) => reference.namespace !== "join" && !(reference.namespace === "value" && scope.program.functions.has(reference.name)));
  const borrowed = new Set(captured.filter((reference) => reference.namespace === "capability").map((reference) => reference.name));
  return [...new Set(captured.map((reference) => reference.name))].flatMap((name): Capture[] => {
    const value = scope.environment.get(name);
    return value === undefined ? [] : [{ name, outer: value, inner: scope.program.fresh("capture"), borrowed: borrowed.has(name) }];
  });
};

const closureEnvironment = (captures: readonly Capture[], code: ClosureCode): ReadonlyMap<string, string> => new Map([...captures.map(({ name, inner }): readonly [string, string] => [name, inner]), ...argumentBindings([...capabilityNames(code.effects), ...code.parameters])]);

// The values a closure is built holding: each capture, and for a thunk the bundle of the function making it.
const heldValues = (captures: readonly Capture[], code: ClosureCode, scope: CScope): readonly string[] => [
  ...captures.map(({ outer, borrowed }) => borrowed || scope.captured?.has(outer) === true ? `lumo_dup(${outer})` : outer),
  ...code.thunk === true ? ["lumo_dup(capabilities)"] : [],
];

const closure = (code: ClosureCode, scope: CScope): Emitted => {
  const captures = capturedNames(code, scope);
  const name = scope.program.fresh("closure_code");
  const compiled = functionCode({ name, body: code.body, captures: captures.map(({ inner }) => inner), parameters: [], environment: closureEnvironment(captures, code), tailCalls: false, ...code.thunk === true ? { bundled: true } : {}, ...code.evidenceKeys === undefined ? {} : { evidenceKeys: code.evidenceKeys } }, scope.program);
  const array = scope.program.fresh("captures");
  const out = writer();
  out.define(...compiled.nested, compiled.definition);
  const result = out.take(temporary(scope, "closure"));
  const held = heldValues(captures, code, scope);
  out.line(`LumoValue ${array}[] = {${held.join(", ")}};`, `${result} = lumo_closure_at(${name}, ${held.length}, ${array}, boundary);`);
  return out.done(result);
};

export { argumentBindings, callOperands, capabilityNames, closure, functionCode, tailArguments };
export type { CompiledFunction };
