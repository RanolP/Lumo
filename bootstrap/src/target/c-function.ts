import type { CEmission, CProgram, CScope, CValue, Emitted, FunctionInfo, Term, TermOf } from "#src/target/c-block.ts";
import { address, duplicate, frameDrops, local, reuseDrops, witness } from "#src/target/c-values.ts";
import { cellAllocator, receivedEvidence } from "#src/target/c-evidence.ts";
import { resultC, signatureArguments } from "#src/target/c-signature.ts";
import { reuseTokens, shapeOf, unreachable, writer } from "#src/target/c-block.ts";
import type { CType } from "#src/target/c-types.ts";
import type { Parameter } from "#src/syntax.ts";
import { convert } from "#src/target/c-convert.ts";
import { emitGlobalBody } from "#src/target/c-tail.ts";
import { freeReferences } from "#src/scope/traverse.ts";
import { muLayout } from "#src/target/c-types.ts";
import { substitute } from "#src/types/substitute.ts";

interface Capture { readonly key: string; readonly value: CValue; readonly capability: boolean }

const bodyReturn = (value: CValue, { scope, out }: Readonly<CEmission>): void => {
  const returned = convert(value, scope.result, { scope, out });
  frameDrops({ scope, out });
  reuseDrops({ scope, out });
  if (scope.result.native === undefined) {out.line(`memcpy(output, ${address(returned)}, (${witness(scope.result, { scope, out })})->size);`, "return;");}
  else {out.line(`return ${returned.expression};`);}
};
const setupArguments = (parameters: readonly Parameter[], scope: Readonly<CScope>): Readonly<CScope> => {
  const bound = parameters.map((parameter, index): readonly [string, CValue] => {
    const type = scope.signature.parameters.at(index);
    if (type === undefined) {throw new Error("internal error: C argument has no type");}
    return [parameter.name, { expression: `arg_${index}`, type }];
  });
  const owned = parameters.flatMap((parameter, index) => scope.program.types.expand(parameter.type).kind === "function" ? [bound.at(index)?.[1]].filter((value) => value !== undefined) : []);
  return { ...scope, environment: new Map([...scope.environment, ...bound]), frame: owned, captured: new Set([...scope.captured, ...owned.map((value) => value.expression)]) };
};
const baseScope = (program: Readonly<CProgram>, type: CType): Readonly<CScope> => {
  const shape = shapeOf(type);
  return { program, environment: new Map(), capabilities: new Map(), witnesses: new Map(shape.types.map((parameter, index) => [parameter.name, `type_${index}`])), loops: new Map(), result: shape.result, boundary: "boundary", installed: [], captured: new Set(), frame: [], reuse: reuseTokens(), reuseLayouts: new Set(), signature: shape };
};
const controlChildren = (node: TermOf<"let" | "match" | "call" | "perform" | "jump" | "bundleAccess" | "bundle" | "with">): readonly Term[] => {
  switch (node.kind) {
    case "let": {return [node.value, node.body];}
    case "match": {return [node.value, ...node.cases.map((branch) => branch.body)];}
    case "call": {return [node.callee, ...node.arguments];}
    case "perform": case "jump": {return node.arguments;}
    case "bundleAccess": {return [node.bundle];}
    case "bundle": {return node.entries.map((entry) => entry.value);}
    case "with": {return [node.body, ...node.entries.map((entry) => entry.kind === "joinEntry" ? entry.joinBody : entry.handler)];}
    default: {return unreachable(node);}
  }
};
const reuseChildren = (node: Term): readonly Term[] => {
  if (node.kind === "tag" || node.kind === "name" || node.kind === "thunk" || node.kind === "function" || node.kind === "handler") {return [];}
  if ("value" in node && node.kind !== "let" && node.kind !== "match") {return [node.value];}
  return node.kind === "tuple" ? node.items : controlChildren(node);
};
const rollLayouts = (node: Term, scope: Readonly<CScope>): readonly string[] => {
  const children = reuseChildren(node).flatMap((child) => rollLayouts(child, scope));
  if (node.kind !== "roll") {return children;}
  const { source } = scope.program.types.lower(node.type);
  if (source.kind !== "mu") {return children;}
  const payload = substitute(source.body, new Map([[source.name, source]]));
  const layout = muLayout(scope.program.types.lower(payload));
  return layout === undefined ? children : [layout, ...children];
};
const defineFunction = (name: string, input: ClosureInput, initial: Readonly<CScope>): void => {
  const { type, parameters, body } = input;
  const { program } = initial;
  const shape = shapeOf(type);
  const scope = setupArguments(parameters, { ...initial, reuseLayouts: new Set(rollLayouts(body, initial)) });
  const out = writer();
  if (input.self === undefined || !emitGlobalBody(input.self, { scope, out })) {bodyReturn(out.take(program.emitTerm(body, scope, scope.result)), { scope, out });}
  const declarations = scope.reuse.tokens.map((token) => `LumoHeader *${token.expression} = NULL;`);
  program.define(`static ${resultC(shape)} ${name}(${signatureArguments(shape, type.native ?? "void *").join(", ")}) {\n${[...declarations, ...out.lines].map((line) => `  ${line}`).join("\n")}\n}`);
};
const capturesOf = (input: ClosureInput, scope: Readonly<CScope>): readonly Capture[] => {
  const boundCapabilities = input.type.signature?.effects.map((effect) => effect.name) ?? [];
  const references = freeReferences(input.body, { values: input.parameters.map((parameter) => parameter.name), capabilities: boundCapabilities });
  const captures = references.flatMap((reference): Capture[] => {
    const capability = reference.namespace === "capability";
    const value = (capability ? scope.capabilities : scope.environment).get(reference.name);
    return value === undefined ? [] : [{ key: reference.name, value, capability }];
  });
  const requirements = input.thunk === true ? (input.type.signature?.effects ?? []).flatMap((effect): readonly Capture[] => {
    const value = scope.capabilities.get(effect.name) ?? scope.capabilities.get(effect.key);
    return value === undefined ? [] : [{ key: effect.name, value, capability: true }, { key: effect.key, value, capability: true }];
  }) : [];
  return [...new Map([...captures, ...requirements].map((capture) => [`${capture.capability}:${capture.key}`, capture])).values()];
};
const closureScope = (input: ClosureInput, captures: readonly Capture[], scope: Readonly<CScope>): Readonly<CScope> => {
  const initial = baseScope(scope.program, input.type);
  const held = captures.map((capture, index): Capture & { readonly inner: CValue } => {
    const expression = `lumo_capture(&self->env, ${index})`;
    return { ...capture, inner: { expression: capture.value.type.native === undefined ? expression : `*(${capture.value.type.native} *)${expression}`, type: capture.value.type } };
  });
  const capturedWitnesses = [...scope.witnesses].map(([name]: readonly [string, string], index): readonly [string, string] => [name, `self->env.types[${index}]`]);
  return { ...initial, abortType: input.abortType ?? scope.abortType, witnesses: new Map([...capturedWitnesses, ...initial.witnesses]), environment: new Map(held.filter((capture) => !capture.capability).map((capture) => [capture.key, capture.inner])), capabilities: new Map([...receivedEvidence(initial.signature, initial), ...held.filter((capture) => capture.capability).map((capture): readonly [string, CValue] => [capture.key, capture.inner])]), captured: new Set(held.map((capture) => capture.inner.expression)) };
};
const allocateClosure = (input: ClosureInput, allocation: { readonly code: string; readonly captures: readonly Capture[] }, { scope, out }: Readonly<CEmission>): CValue => {
  const name = scope.program.fresh("closure");
  const boundary = input.clause === true || scope.abortType === undefined ? "NULL" : scope.boundary;
  const types = [...scope.witnesses.values()];
  if (allocation.captures.length === 0 && types.length === 0 && boundary === "NULL") {
    scope.program.define(`static ${input.type.native?.replace(/\s*\*$/u, "")} ${name} = {.env = {.header = {0}}, .code = ${allocation.code}};`);
    return { expression: `&${name}`, type: input.type, constant: true };
  }
  const values = allocation.captures.map((capture) => local(capture.capability || scope.captured.has(capture.value.expression) ? duplicate(capture.value, { scope, out }) : capture.value, { scope, out }));
  const arrays = { witnesses: scope.program.fresh("capture_witnesses"), values: scope.program.fresh("capture_values"), types: scope.program.fresh("type_witnesses") };
  out.line(`const LumoWitness *${arrays.witnesses}[] = {${values.map((value) => witness(value.type, { scope, out })).join(", ")}};`, `const void *${arrays.values}[] = {${values.map((value) => address(value)).join(", ")}};`, `const LumoWitness *${arrays.types}[] = {${types.join(", ")}};`, `${input.type.native} ${name} = (${input.type.native})lumo_environment(${cellAllocator(input.allocator, { scope, out })}, sizeof(*${name}), ${values.length}, ${arrays.witnesses}, ${arrays.values}, ${types.length}, ${arrays.types}, ${boundary});`, `${name}->code = ${allocation.code};`);
  return { expression: name, type: input.type };
};
export const closure = (input: ClosureInput, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const captures = capturesOf(input, scope);
  const code = scope.program.fresh("closure_code");
  defineFunction(code, input, closureScope(input, captures, scope));
  return out.done(allocateClosure(input, { code, captures }, { scope, out }));
};
export const globalValue = (name: string, type: CType, scope: Readonly<CScope>): Emitted => {
  const info = scope.program.functions.get(name);
  if (info === undefined) {throw new Error(`internal error: unknown C global ${name}`);}
  const inner = scope.program.fresh("global_closure");
  scope.program.define(`static ${info.type.native?.replace(/\s*\*$/u, "")} ${inner} = {.env = {.header = {0}}, .code = ${info.name}};`);
  const shape = shapeOf(type);
  const names = { code: scope.program.fresh("global_thunk"), cell: scope.program.fresh("global_thunk_cell") };
  scope.program.define(`static ${resultC(shape)} ${names.code}(${signatureArguments(shape, type.native ?? "void *").join(", ")}) { return (${shape.result.native})&${inner}; }`);
  scope.program.define(`static ${type.native?.replace(/\s*\*$/u, "")} ${names.cell} = {.env = {.header = {0}}, .code = ${names.code}};`);
  return { lines: [], value: { expression: `&${names.cell}`, type, constant: true } };
};

export interface ClosureInput {
  readonly type: CType;
  readonly body: Term;
  readonly parameters: readonly Parameter[];
  readonly thunk?: boolean;
  readonly abortType?: CType;
  readonly clause?: boolean;
  // A global function, whose self calls may loop and whose tail calls may be C tail calls.
  readonly self?: FunctionInfo["declaration"];
  // A thunk or handler clause that captures anything is built from the Alloc evidence this names.
  readonly allocator?: string;
}

export const compileGlobal = (info: FunctionInfo, program: Readonly<CProgram>): void => {
  const initial = baseScope(program, info.type);
  defineFunction(info.name, { type: info.type, parameters: info.declaration.parameters, body: info.declaration.body, self: info.declaration }, { ...initial, capabilities: receivedEvidence(initial.signature, initial) });
};
