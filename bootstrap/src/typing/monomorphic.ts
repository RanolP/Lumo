import type { CapabilityInstance, Comput, Type, Value } from "#src/syntax.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { childrenOf } from "#src/scope/traverse.ts";
import { fail } from "#src/diagnostic.ts";
import { freeTypeVariables } from "#src/types/substitute.ts";

// A generic function whose cap type arguments mention its type parameters is copied per instantiation after checking (src/lowering/monomorphise.ts), so check rejects the programs that copy cannot handle.

type Names = Readonly<ReadonlySet<string>>;
type Term = Value | Comput;
type Call = Extract<Comput, { readonly kind: "call" }>;

interface NameCall {
  readonly name: string;
  readonly call: Call;
}

const termsIn = (node: Term): readonly Term[] => [node, ...childrenOf(node).flatMap((child) => termsIn(child.node))];

const mentions = (types: readonly Type[], names: Names): boolean => types.some((type) => freeTypeVariables(type, new Set()).some((name) => names.has(name)));

// The cap instances a term writes, whose type arguments are what its slots are made of.
const instancesIn = (node: Term): readonly CapabilityInstance[] => {
  if (node.kind === "perform") {return [node];}
  if (node.kind === "handler") {return node.capabilities;}
  return node.kind === "with" ? node.bindings : [];
};

const parameterNames = (declaration: TypedFunctionDeclaration): Names => new Set(declaration.typeParameters.map(({ name }) => name));

const nameCalls = (declaration: TypedFunctionDeclaration): readonly NameCall[] => termsIn(declaration.body).flatMap((term) => term.kind === "call" && term.callee.kind === "name" ? [{ name: term.callee.name, call: term }] : []);

const writesParameterInCap = (declaration: TypedFunctionDeclaration): boolean => {
  const names = parameterNames(declaration);
  return termsIn(declaration.body).some((term) => instancesIn(term).some((instance) => mentions(instance.args ?? [], names)));
};

const callsCopiedWithParameter = (declaration: TypedFunctionDeclaration, copied: Names): boolean => {
  const names = parameterNames(declaration);
  return nameCalls(declaration).some(({ name, call }) => copied.has(name) && mentions(call.typeArguments, names));
};

// The generic functions that are copied per instantiation: those writing a type parameter in a cap type argument, and those passing one on to such a function.
const functionsToCopy = (functions: readonly TypedFunctionDeclaration[]): Names => {
  const generic = functions.filter((declaration) => declaration.typeParameters.length > 0);
  const copied = new Set(generic.filter((declaration) => writesParameterInCap(declaration)).map(({ name }) => name));
  let grown = true;
  while (grown) {
    const before = copied.size;
    for (const declaration of generic) {
      if (callsCopiedWithParameter(declaration, copied)) {copied.add(declaration.name);}
    }
    grown = copied.size > before;
  }
  return copied;
};

type CallGraph = Readonly<ReadonlyMap<string, readonly string[]>>;

const reaches = (graph: CallGraph, from: string, to: string): boolean => {
  const seen = new Set<string>();
  const pending = [from];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (name === to) {return true;}
    if (!seen.has(name)) {
      seen.add(name);
      pending.push(...graph.get(name) ?? []);
    }
  }
  return false;
};

// One type argument of a call between copied functions: the caller's type parameter it mentions, the callee's type parameter it feeds, and whether it is more than the bare parameter.
interface Flow {
  readonly from: string;
  readonly to: string;
  readonly expanding: boolean;
  readonly callee: string;
  readonly call: Call;
}

const flowsOf = (declaration: TypedFunctionDeclaration, functions: Readonly<ReadonlyMap<string, TypedFunctionDeclaration>>): readonly Flow[] => {
  const own = parameterNames(declaration);
  return nameCalls(declaration).flatMap(({ name, call }) => (functions.get(name)?.typeParameters ?? []).flatMap((parameter, index) => {
    const argument = call.typeArguments[index];
    const mentioned = [...new Set(freeTypeVariables(argument, new Set()).filter((variable) => own.has(variable)))];
    const bare = argument.kind === "name" && argument.args.length === 0;
    return mentioned.map((variable): Flow => ({ from: `${declaration.name}#${variable}`, to: `${name}#${parameter.name}`, expanding: !bare, callee: name, call }));
  }));
};

// Copies stay finite unless a type parameter's argument can grow around a cycle of calls (ECMA-335 II.9.2): an expanding flow that lies on a cycle of flows between type parameters.
const validateRecursion = (copiedFunctions: readonly TypedFunctionDeclaration[]): void => {
  const byName = new Map(copiedFunctions.map((declaration) => [declaration.name, declaration]));
  const flows = copiedFunctions.flatMap((declaration) => flowsOf(declaration, byName));
  const graph: CallGraph = new Map(flows.map(({ from }) => [from, flows.filter((flow) => flow.from === from).map(({ to }) => to)]));
  const growing = flows.find((flow) => flow.expanding && reaches(graph, flow.to, flow.from));
  if (growing !== undefined) {fail(growing.call.loc, `polymorphic recursion through '${growing.callee}' cannot be copied per instantiation`);}
};

const validateNotValue = (declaration: TypedFunctionDeclaration, copied: Names): void => {
  const callees = new Set<Term>(termsIn(declaration.body).flatMap((term) => term.kind === "call" ? [term.callee] : []));
  for (const term of termsIn(declaration.body)) {
    if (term.kind === "name" && copied.has(term.name) && !callees.has(term)) {fail(term.loc, `generic function '${term.name}' has capability type arguments that mention its type parameters, so it can only be called, not used as a value`);}
  }
};

// A copied function is only ever called: it has no single instantiation to be used as a value, and recursion through it cannot grow its type arguments.
const validateCopyable = (program: TypedProgram): void => {
  const functions = program.declarations.filter((declaration) => declaration.kind === "functionDeclaration");
  const copied = functionsToCopy(functions);
  const copiedFunctions = functions.filter(({ name }) => copied.has(name));
  for (const declaration of functions) {validateNotValue(declaration, copied);}
  validateRecursion(copiedFunctions);
};

export { functionsToCopy, validateCopyable };
