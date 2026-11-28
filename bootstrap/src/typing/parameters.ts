import type { Parameter, Type } from "#src/syntax.ts";
import { isComputation, normalize } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { capturesOf } from "#src/types/equivalence.ts";

// The scopes open around a point: those the values in scope are local to, and the handler clauses being checked.
interface Open {
  readonly values: Readonly<ReadonlyMap<string, Type>>;
  readonly clauses: readonly string[];
}

// A scope id is shown as @1, @2, and numbers the scopes already open.
const openScopes = (open: Open & { readonly aliases: Aliases }): number => new Set([...open.clauses, ...[...open.values.values()].flatMap((type) => capturesOf(open.aliases, type).filter((capture) => capture.startsWith("@")))]).size;

const nextScope = (open: Open & { readonly aliases: Aliases }): string => `@${openScopes(open) + 1}`;

// What a callee holds of a parameter: a computation, or a thunk with no written capture set, was made in its caller's scope, so the callee holds it local to its own call scope, which it cannot name.
const received = (aliases: Aliases, type: Type, id: string): Type => {
  if (isComputation(aliases, type)) {return { kind: "thunk", aborts: false, effects: [], computation: type, captures: [id], loc: type.loc };}
  const thunk = normalize(aliases, type);
  return thunk.kind === "thunk" && thunk.captures.length === 0 ? { ...thunk, captures: [id] } : type;
};

const receivedValues = (parameters: readonly Parameter[], scene: Open & { readonly aliases: Aliases }): readonly [string, Type][] => {
  const opened = openScopes(scene);
  return parameters.map(({ name, type }, index): [string, Type] => [name, received(scene.aliases, type, `@${opened + index + 1}`)]);
};

// The names of the parameters that are computations: they are called, never consumed.
const computationParameters = (aliases: Aliases, parameters: readonly Parameter[]): readonly string[] => parameters.filter(({ type }) => isComputation(aliases, type)).map(({ name }) => name);

export { computationParameters, nextScope, receivedValues };
