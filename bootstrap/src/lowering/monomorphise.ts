import type { Alias, Aliases } from "#src/types/declarations.ts";
import type { CapabilityInstance, Cases, Declaration, Type } from "#src/syntax.ts";
import type { TypedComput, TypedFunctionDeclaration, TypedProgram, TypedValue } from "#src/typing/typed.ts";
import { capabilityKey, typeKey } from "#src/types/normalize.ts";
import { fail, unreachable } from "#src/diagnostic.ts";
import { substitute, substituteEffects } from "#src/types/substitute.ts";
import { dispatch } from "#src/syntax.ts";
import { effectSet } from "#src/effects/reference.ts";
import { functionsToCopy } from "#src/typing/monomorphic.ts";

// A capability's runtime identity is its name and type arguments (capabilityKey), which a generic function's body can only write in terms of its type parameters.
// So a function whose cap type arguments mention its type parameters is copied once per instantiation, f[String] and f[Int], and each copy computes its slots at its own type arguments.
// Only slots, callees and the written cap instances change in a copy; the other recorded types keep the generic function's own.

type Substitutions = Readonly<ReadonlyMap<string, Type>>;
type Names = Readonly<ReadonlySet<string>>;

// What a rewrite of one declaration needs: the type arguments to put in for the type parameters, and where a call to a copied function goes.
interface Context {
  readonly substitutions: Substitutions;
  readonly aliases: Aliases;
  readonly copied: Names;
  readonly specialise: (name: string, typeArguments: readonly Type[]) => string;
}

// One rewrite in progress: its context and the two mutually recursive rebuilds.
interface Rewriting {
  readonly context: Context;
  readonly value: (child: TypedValue) => TypedValue;
  readonly comput: (child: TypedComput) => TypedComput;
  readonly within: (substitutions: Substitutions) => Rewriting;
}

type Rewrite = (rewriting: Rewriting) => TypedComput;
type TypedOf<Kind extends TypedComput["kind"]> = Extract<TypedComput, { readonly kind: Kind }>;

// Check rejects polymorphic recursion, the only way copies could grow without bound; this stops a violation instead of looping.
const maxCopies = 10_000;

const noSubstitutions: Substitutions = new Map();

const instanceAt = <Instance extends CapabilityInstance>(instance: Instance, substitutions: Substitutions): Instance => instance.args === undefined || substitutions.size === 0 ? instance : { ...instance, args: instance.args.map((argument) => substitute(argument, substitutions)) };

const rewriteValue = (current: TypedValue, { context, comput }: Pick<Rewriting, "comput" | "context">): TypedValue => {
  const again = (child: TypedValue): TypedValue => rewriteValue(child, { context, comput });
  switch (current.kind) {
    case "name": {
      if (context.copied.has(current.name)) {fail(current.loc, `generic function '${current.name}' has capability type arguments that mention its type parameters, so it can only be called, not used as a value`);}
      return current;
    }
    case "tag": { return current; }
    case "tuple": { return { ...current, items: current.items.map((item) => again(item)) }; }
    case "thunk": { return { ...current, body: comput(current.body) }; }
    case "roll": case "unroll": case "assertValue": { return { ...current, value: again(current.value) }; }
    default: { return unreachable(current); }
  }
};

const rewriteValueSlot = (node: TypedOf<"return" | "dup" | "drop" | "abort" | "force">): Rewrite => ({ value }) => ({ ...node, value: value(node.value) });

const rewriteCall = (node: TypedOf<"call">): Rewrite => ({ context, value, comput }) => {
  const typeArguments = node.typeArguments.map((argument) => substitute(argument, context.substitutions));
  const args = node.arguments.map((argument) => value(argument));
  if (node.callee.kind === "name") {
    const copy = context.copied.has(node.callee.name);
    return { ...node, callee: copy ? { ...node.callee, name: context.specialise(node.callee.name, typeArguments) } : node.callee, typeArguments: copy ? [] : typeArguments, arguments: args };
  }
  return { ...node, callee: comput(node.callee), typeArguments, arguments: args };
};

const rewritePerform = (node: TypedOf<"perform">): Rewrite => ({ context, value }) => {
  const args = node.arguments.map((argument) => value(argument));
  if (context.substitutions.size === 0) {return { ...node, arguments: args };}
  const instance = instanceAt(node, context.substitutions);
  const operationEffects = substituteEffects(node.operationEffects, context.substitutions);
  return {
    ...instance,
    ...(node.slot === undefined ? {} : { slot: capabilityKey(context.aliases, instance) }),
    arguments: args,
    operationEffects,
    operationSlots: [...effectSet(context.aliases, operationEffects).keys()],
  };
};

// A function expression's own type parameters shadow the declaration's of the same name.
const rewriteFunction = (node: TypedOf<"function">): Rewrite => ({ context, within }) => {
  const own = new Set(node.typeParameters.map(({ name }) => name));
  const substitutions = new Map(context.substitutions);
  for (const name of own) {substitutions.delete(name);}
  const inner = within(substitutions);
  return { ...node, effects: substituteEffects(node.effects, substitutions), body: inner.comput(node.body) };
};

const rewriteCases: Cases<TypedComput, Rewrite> = {
  return: rewriteValueSlot,
  dup: rewriteValueSlot,
  drop: rewriteValueSlot,
  abort: rewriteValueSlot,
  force: rewriteValueSlot,
  assertComput: (node) => ({ comput }) => ({ ...node, value: comput(node.value) }),
  call: rewriteCall,
  perform: rewritePerform,
  function: rewriteFunction,
  jump: (node) => ({ value }) => ({ ...node, arguments: node.arguments.map((argument) => value(argument)) }),
  bundleAccess: (node) => ({ comput }) => ({ ...node, bundle: comput(node.bundle) }),
  bundle: (node) => ({ comput }) => ({ ...node, entries: node.entries.map((entry) => ({ ...entry, value: comput(entry.value) })) }),
  handler: (node) => ({ context, comput }) => ({
    ...node,
    capabilities: node.capabilities.map((capability) => {
      const instance = instanceAt(capability, context.substitutions);
      return { ...instance, slot: context.substitutions.size === 0 ? capability.slot : capabilityKey(context.aliases, instance), entries: capability.entries.map((entry) => ({ ...entry, value: comput(entry.value) })) };
    }),
  }),
  let: (node) => ({ comput }) => ({ ...node, value: comput(node.value), body: comput(node.body) }),
  match: (node) => ({ value, comput }) => ({ ...node, value: value(node.value), cases: node.cases.map((matchCase) => ({ ...matchCase, body: comput(matchCase.body) })) }),
  join: (node) => ({ comput }) => ({ ...node, joinBody: comput(node.joinBody), body: comput(node.body) }),
  with: (node) => ({ context, comput }) => ({
    ...node,
    bindings: node.bindings.map((binding) => {
      const instance = instanceAt(binding, context.substitutions);
      return context.substitutions.size === 0 ? binding : { ...instance, slot: capabilityKey(context.aliases, instance) };
    }),
    handler: comput(node.handler),
    body: comput(node.body),
  }),
};

const rewriting = (context: Context): Rewriting => {
  const current: Rewriting = {
    context,
    value: (child) => rewriteValue(child, current),
    comput: (child) => dispatch(child, rewriteCases)(current),
    within: (substitutions) => rewriting({ ...context, substitutions }),
  };
  return current;
};

const isFunction = (declaration: TypedProgram["declarations"][number]): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration";

const aliasesOf = (declarations: readonly Declaration[]): Aliases => new Map(declarations.flatMap((declaration): [string, Alias][] => declaration.kind === "typeDeclaration" ? [[declaration.name, declaration]] : []));

interface Copy {
  readonly name: string;
  readonly declaration: TypedFunctionDeclaration;
  readonly typeArguments: readonly Type[];
}

// The declaration at one instantiation: its type parameters replaced by the type arguments, and its body's slots recomputed.
const copyOf = ({ name, declaration, typeArguments }: Copy, context: Omit<Context, "substitutions">): TypedFunctionDeclaration => {
  const substitutions: Substitutions = new Map(declaration.typeParameters.map(({ name: parameter }, index) => [parameter, substitute(typeArguments[index] ?? fail(declaration.loc, "internal error: missing type argument"), noSubstitutions)]));
  return {
    ...declaration,
    name,
    typeParameters: [],
    effects: substituteEffects(declaration.effects, substitutions),
    parameters: declaration.parameters.map((parameter) => ({ ...parameter, type: substitute(parameter.type, substitutions) })),
    result: substitute(declaration.result, substitutions),
    body: rewriting({ ...context, substitutions }).comput(declaration.body),
  };
};

interface CopyQueue {
  readonly specialise: Context["specialise"];
  readonly copies: (context: Omit<Context, "substitutions">) => readonly TypedFunctionDeclaration[];
}

// Where a call to a copied function goes: a name per instantiation, each queued to be copied once, including the copies those copies call.
const copyQueue = (aliases: Aliases, functions: readonly TypedFunctionDeclaration[]): CopyQueue => {
  const pending: Copy[] = [];
  const known = new Set<string>();
  return {
    specialise: (name, typeArguments): string => {
      const copy = `${name}[${typeArguments.map((argument) => typeKey(aliases, argument)).join(",")}]`;
      const declaration = functions.find((candidate) => candidate.name === name);
      if (declaration === undefined) {throw new Error(`internal error: copied function '${name}' is not declared`);}
      if (!known.has(copy)) {
        if (known.size >= maxCopies) {throw new Error(`internal error: '${name}' has more than ${maxCopies} copies; polymorphic recursion should have been rejected by check`);}
        known.add(copy);
        pending.push({ name: copy, declaration, typeArguments });
      }
      return copy;
    },
    copies: (context): readonly TypedFunctionDeclaration[] => {
      const copies: TypedFunctionDeclaration[] = [];
      for (let copy = pending.shift(); copy !== undefined; copy = pending.shift()) {copies.push(copyOf(copy, context));}
      return copies;
    },
  };
};

// Replaces each function whose cap type arguments mention its type parameters by one copy per instantiation the program calls; a program with no such function is returned as it is.
export const monomorphise = (program: TypedProgram): TypedProgram => {
  const functions = program.declarations.filter((declaration) => isFunction(declaration));
  const copied = functionsToCopy(functions);
  if (copied.size === 0) {return program;}
  const aliases = aliasesOf(program.declarations);
  const queue = copyQueue(aliases, functions);
  const context = { aliases, copied, specialise: queue.specialise };
  const kept = program.declarations.flatMap((declaration): TypedProgram["declarations"] => {
    if (!isFunction(declaration)) {return [declaration];}
    return copied.has(declaration.name) ? [] : [{ ...declaration, body: rewriting({ ...context, substitutions: noSubstitutions }).comput(declaration.body) }];
  });
  return { declarations: [...kept, ...queue.copies(context)] };
};
