import type { Capture, Loc, Parameter, Type } from "#src/syntax.ts";
import { atLocality, isComputation, normalize } from "#src/types/normalize.ts";
import { capturesOf, distinctCaptures, isScope, scopeCapture, writesNoCaptures } from "#src/types/equivalence.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { CheckContext } from "#src/typing/context.ts";
import { requireValueNames } from "#src/typing/context.ts";
import { resolvedType } from "#src/typing/elaboration.ts";

// The scopes open around a point: those the values in scope are local to, and the handler clauses being checked.
interface Open {
  readonly values: Readonly<ReadonlyMap<string, Type>>;
  readonly clauses: readonly Capture[];
}

// A scope id is shown as @1, @2, and numbers the scopes already open.
const openScopes = (open: Open & { readonly aliases: Aliases }): number => distinctCaptures(open.aliases, [...open.clauses, ...[...open.values.values()].flatMap((type) => capturesOf(open.aliases, type).filter((capture) => isScope(capture)))]).length;

const nowhere: Loc = { line: 0, column: 0 };

const nextScope = (open: Open & { readonly aliases: Aliases }, loc: Loc = nowhere): Capture => scopeCapture(openScopes(open) + 1, loc);

// What a callee holds of a parameter. A computation was made in its caller's scope, and a parameter whose type writes no
// Captures takes an argument of any locality, so the callee holds either in its own call scope, which only the
// Parameter's name names (ltir.typ, 매개변수). A type that writes captures holds what they name, an earlier parameter's
// Name standing for that parameter's scope. Whether the parameter is open is what its type writes, not what the names
// It writes hold: `at {v}` for a v that holds nothing still holds what v holds.
const received = (aliases: Aliases, type: { readonly written: Type; readonly resolved: Type }, id: Capture): Type => {
  const { written, resolved } = type;
  if (isComputation(aliases, written)) {return { kind: "thunk", aborts: false, effects: [], computation: written, captures: [id], loc: written.loc };}
  if (!writesNoCaptures(aliases, written)) {return resolved;}
  const normal = normalize(aliases, resolved);
  return normal.kind === "thunk" ? { ...normal, captures: [id] } : atLocality(aliases, resolved, [id]);
};

const receivedValues = (parameters: readonly Parameter[], scene: Open & Pick<CheckContext, "aliases" | "capabilities" | "globals">): readonly [string, Type][] => {
  requireValueNames(scene.capabilities, parameters);
  const opened = openScopes(scene);
  const values = new Map(scene.values);
  return parameters.map(({ name, type }, index): [string, Type] => {
    const held = received(scene.aliases, { written: type, resolved: resolvedType({ ...scene, values }, type) }, scopeCapture(opened + index + 1, type.loc));
    values.set(name, held);
    return [name, held];
  });
};

// The names of the parameters that are computations: they are called, never consumed.
const computationParameters = (aliases: Aliases, parameters: readonly Parameter[]): readonly string[] => parameters.filter(({ type }) => isComputation(aliases, type)).map(({ name }) => name);

export { computationParameters, nextScope, receivedValues };
