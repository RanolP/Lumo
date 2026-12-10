import type { Parameter, Type } from "#src/syntax.ts";
import { atLocality, isComputation, normalize } from "#src/types/normalize.ts";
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
// A handler clause takes its arguments at any locality (perform.ts), so it holds every argument that has no written capture set in its own call scope.
const received = (aliases: Aliases, type: Type, scene: { readonly id: string; readonly clause: boolean }): Type => {
  const { id } = scene;
  if (isComputation(aliases, type)) {return { kind: "thunk", aborts: false, effects: [], computation: type, captures: [id], loc: type.loc };}
  const normal = normalize(aliases, type);
  if (normal.kind === "thunk") {return normal.captures.length === 0 ? { ...normal, captures: [id] } : type;}
  return scene.clause && capturesOf(aliases, type).length === 0 ? atLocality(aliases, type, [id]) : type;
};

const receivedValues = (parameters: readonly Parameter[], scene: Open & { readonly aliases: Aliases; readonly clause: boolean }): readonly [string, Type][] => {
  const opened = openScopes(scene);
  return parameters.map(({ name, type }, index): [string, Type] => [name, received(scene.aliases, type, { id: `@${opened + index + 1}`, clause: scene.clause })]);
};

// The names of the parameters that are computations: they are called, never consumed.
const computationParameters = (aliases: Aliases, parameters: readonly Parameter[]): readonly string[] => parameters.filter(({ type }) => isComputation(aliases, type)).map(({ name }) => name);

export { computationParameters, nextScope, receivedValues };
