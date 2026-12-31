import type { CapabilityInstance, Capture, Value } from "#src/syntax.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import type { BodyCaptureFacts } from "#src/lumo/lowering/body-captures.ts";
import type { CaptureAnalysis } from "#src/lumo/lowering/captures.ts";
import type { CellFacts } from "#src/lumo/lowering/cells.ts";
import type { Summaries } from "#src/lumo/lowering/summaries.ts";

// What lowering a function's body sees where an expression is: the captures of its bindings and the capability
// Variables its requirements are passed by.
interface CaptureScope {
  readonly captures: Readonly<ReadonlyMap<Binding, readonly Capture[]>>;
  readonly typeNames: readonly string[];
  // The capability variable each requirement in scope is passed by, by its number (writtenId).
  readonly runtime?: Readonly<ReadonlyMap<number, CapabilityInstance>>;
  // The variables of the enclosing function's own requirements, which a with or a call's impl may shadow in runtime.
  readonly functionRuntime?: Readonly<ReadonlyMap<number, CapabilityInstance>>;
  readonly boxed?: boolean;
  // The closure made here is given where a fn type is written, which takes a fn that returns.
  readonly returns?: boolean;
  // A clause of an impl written in a with names what it requires as the with does, so the with hands it over.
  readonly clause?: boolean;
  // The handlers of the withs around that chose an impl that may abort or wrote one in place: a closure made in their
  // Scope holds them rather than rebuilding the impl.
  readonly held?: Readonly<ReadonlyMap<number, CapabilityInstance>>;
  // In a clause of an impl written in a with whose block changes places: their values from before it, which an abort
  // Gives back with its own.
  readonly abortCarry?: readonly Value[];
}
// What lowering one function reads of the module's analysis: the functions' summaries, the captures of the body being
// Lowered, the module's functions' names, which a requirement's name avoids, and the names the lowering has used.
interface FunctionContext {
  readonly analysis: Readonly<InstanceType<typeof CaptureAnalysis>>;
  readonly summaries: Summaries;
  readonly cells: CellFacts;
  readonly body: BodyCaptureFacts;
  readonly reserved: readonly string[];
  readonly aborting: Readonly<ReadonlySet<string>>;
  readonly used: Readonly<Set<string>>;
}

export type { CaptureScope, FunctionContext };
