import type { Capture, Parameter, Type } from "#src/syntax.ts";
import { captureId, capturesOf, hasCapture, isScope } from "#src/types/equivalence.ts";
import { freeNames, patternNames } from "#src/scope/traverse.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { TypedComput } from "#src/typing/typed.ts";
import { describeCapture } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";

// What each name in scope holds: the capability variables and scopes its type is local to.
type Held = Readonly<ReadonlyMap<string, readonly Capture[]>>;

// The call scopes this function opens for its own parameters, by number (captureId): the captures a parameter's received type has beyond what was written.
const ownScopes = (parameters: readonly Parameter[], context: CheckContext): ReadonlySet<number> => new Set(parameters.flatMap(({ name, type }) => {
  const written = capturesOf(context.aliases, type);
  const received = context.values.get(name);
  return received === undefined ? [] : capturesOf(context.aliases, received).filter((capture) => isScope(capture) && !hasCapture(context.aliases, written, capture)).map((capture) => captureId(context.aliases, capture));
}));

interface LocalityScene {
  readonly held: Held;
  readonly own: Readonly<ReadonlySet<number>>;
  readonly aliases: Aliases;
}

const heldBy = (names: readonly string[], held: Held): readonly Capture[] => names.flatMap((name) => held.get(name) ?? []);

const withHeld = (scene: LocalityScene, bound: readonly (readonly [string, readonly Capture[]])[]): LocalityScene => ({ ...scene, held: new Map([...scene.held, ...bound]) });

// The computations a tail position continues into, each with what its names hold.
const continuations = (term: TypedComput, scene: LocalityScene): readonly (readonly [TypedComput, LocalityScene])[] => {
  if (term.kind === "assertComput") {return [[term.value, scene]];}
  if (term.kind === "with") {return [[term.body, scene]];}
  if (term.kind === "let") {return [[term.body, withHeld(scene, [[term.name, capturesOf(scene.aliases, term.value.type)]])]];}
  if (term.kind !== "match") {return [];}
  const bound = capturesOf(scene.aliases, term.value.type);
  return term.cases.map((matchCase) => [matchCase.body, withHeld(scene, patternNames(matchCase.pattern).map((name): [string, readonly Capture[]] => [name, bound]))]);
};

// A local fn is a computation, whose type has no capture set to carry its locality: where it is the result of a call, the call scopes it holds must not be its own.
const localTail = (term: TypedComput, scene: LocalityScene): Capture | undefined => {
  if (term.kind === "function") {return heldBy(freeNames(term).values, scene.held).find((capture) => scene.own.has(captureId(scene.aliases, capture)));}
  return continuations(term, scene).map(([next, nested]) => localTail(next, nested)).find((found) => found !== undefined);
};

const requireNoLocalTail = (body: TypedComput, scene: { readonly parameters: readonly Parameter[]; readonly context: CheckContext }): void => {
  const { context } = scene;
  const held = new Map([...context.values].map(([name, type]: readonly [string, Type]): [string, readonly Capture[]] => [name, capturesOf(context.aliases, type)]));
  const scope = localTail(body, { held, own: ownScopes(scene.parameters, context), aliases: context.aliases });
  if (scope !== undefined) {fail(body.loc, `a local function is local to the scope ${describeCapture(scope)} and cannot be returned or stored out of it`);}
};

export { requireNoLocalTail };
