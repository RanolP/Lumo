import type { Allocation, EffectDemand } from "#src/effects/demand.ts";
import type { Capture, Comput, Loc, Type, Value } from "#src/syntax.ts";
import { allocatorCapture, combineDemands, demandAllocator, noDemand } from "#src/effects/demand.ts";
import { bug, nowhere } from "#src/diagnostic.ts";
import { distinctCaptures, normalize } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { TypedValue } from "#src/typing/typed.ts";
import { capturesOf } from "#src/types/equivalence.ts";
import { changed } from "#src/syntax.ts";
import { freeNames } from "#src/scope/traverse.ts";
import { variableId } from "#src/effects/variables.ts";


// The type of a value that holds a cell built from the Alloc in scope: it captures the variable `Alloc`.
const capturingAllocator = (aliases: Aliases, type: Type): Type => {
  if (type.kind === "thunk" || type.kind === "handler") {return changed(type, { captures: distinctCaptures(aliases, [...type.captures, allocatorCapture]) });}
  if (type.kind === "name" || type.kind === "tuple" || type.kind === "union" || type.kind === "mu") {return changed(type, { captures: distinctCaptures(aliases, [...type.captures ?? capturesOf(aliases, type), allocatorCapture]) });}
  return bug(nowhere, "a heap cell's type cannot carry a capture set");
};

// A rolled value's written type with no capture set has it inferred: the cell captures the Alloc it is built from.
const omitsCaptures = (type: Type): boolean => (type.kind === "name" || type.kind === "tuple" || type.kind === "union" || type.kind === "mu") && type.captures === undefined;
const rollTarget = (aliases: Aliases, type: Type): Type => omitsCaptures(type) ? capturingAllocator(aliases, type) : type;

// Whether a thunk or handler holds anything from where it is made: a local value or a capability variable. One that holds nothing is static.
const capturesAnything = (term: Value | Comput, context: CheckContext): boolean => {
  const free = freeNames(term);
  const local = free.values.some((name) => context.values.has(name) && context.values.get(name) !== context.globals.get(name));
  return local || free.capabilities.some((capture) => context.capabilities.has(variableId(context.aliases, capture)));
};

// What a thunk or handler needs to be built: when it captures anything, the variable `Alloc` it then captures too and that
// Alloc's evidence; and its body's demand, with the Alloc's added.
interface CellAllocation {
  readonly captured: readonly Capture[];
  readonly allocator?: Allocation["allocator"];
  readonly demand: EffectDemand;
}

const cellAllocation = (term: Value | Comput, context: CheckContext, scene: { readonly loc: Loc; readonly demand?: EffectDemand }): CellAllocation => {
  const { demand: held = noDemand } = scene;
  if (!capturesAnything(term, context)) {return { captured: [], demand: held };}
  const { demand, allocator } = demandAllocator(context, scene.loc);
  return { captured: [allocatorCapture], allocator, demand: combineDemands([held, demand]) };
};

// A rolled value without a payload is a bare tag, which the targets keep unboxed.
const hasPayload = (aliases: Aliases, value: TypedValue): boolean => {
  const only = value.kind === "tuple" && value.items.length === 1 ? value.items[0] ?? value : value;
  return only.kind !== "tag" && normalize(aliases, only.type).kind !== "tag";
};

// A roll of a value with a payload builds a cell from the Alloc in scope, which the rolled value captures; a bare tag
// Builds none and keeps its written type.
const rolledCell = (context: CheckContext, roll: { readonly loc: Loc; readonly value: TypedValue; readonly written: Type; readonly rolled: Type }): Allocation & { readonly type: Type } | { readonly type: Type; readonly allocator?: undefined; readonly demand: EffectDemand } => {
  if (!hasPayload(context.aliases, roll.value)) {return { type: roll.written, demand: noDemand };}
  return { ...demandAllocator(context, roll.loc), type: capturingAllocator(context.aliases, roll.rolled) };
};

export { cellAllocation, omitsCaptures, rollTarget, rolledCell };
