import type { Comput, Loc, Type, Value } from "#src/syntax.ts";
import { capabilityKey, normalize } from "#src/types/normalize.ts";
import { combineDemands, demandCapability, noDemand, resolve } from "#src/effects/demand.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { EffectDemand } from "#src/effects/demand.ts";
import type { TypedValue } from "#src/typing/typed.ts";
import { capturesOf } from "#src/types/equivalence.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { freeNames } from "#src/scope/traverse.ts";

// The implicit cap a heap cell is built from; its unnamed requirement binds the capability variable of the same name (ltir.typ 셀 할당).
const allocatorName = "Alloc";

// What building a cell needs from the effect set, and the evidence of the Alloc it builds the cell from.
interface Allocation {
  readonly demand: EffectDemand;
  readonly allocator: string;
}

// Building a heap cell requires the unnamed Alloc as a perform of it does: from the effect set, or through the variable `Alloc` a thunk captures.
const requireAllocator = (context: CheckContext, loc: Loc): Allocation => {
  const effect = { kind: "capability", capability: allocatorName, loc } as const;
  const variable = context.capabilities.get(allocatorName);
  if (variable !== undefined && describeCapability(variable) !== allocatorName) {fail(loc, `building a heap cell requires capability '${allocatorName}', but the variable '${allocatorName}' is ${describeCapability(variable)}`);}
  const direct = context.effects.has(capabilityKey(context.aliases, effect));
  const demand = variable !== undefined && !direct ? noDemand : demandCapability(context, effect, { loc, message: `building a heap cell requires capability '${allocatorName}', which is not available` });
  return { demand, allocator: resolve(context, allocatorName) };
};

// The type of a value that holds a cell built from the Alloc in scope: it captures the variable `Alloc`.
const capturingAllocator = (aliases: Aliases, type: Type): Type => {
  if (type.kind === "thunk" || type.kind === "handler") {return { ...type, captures: [...new Set([...type.captures, allocatorName])] };}
  if (type.kind === "name" || type.kind === "tuple" || type.kind === "union" || type.kind === "mu") {return { ...type, captures: [...new Set([...type.captures ?? capturesOf(aliases, type), allocatorName])] };}
  return fail(type.loc, "internal error: a heap cell's type cannot carry a capture set");
};

// A rolled value's written type with no capture set has it inferred: the cell captures the Alloc it is built from.
const omitsCaptures = (type: Type): boolean => (type.kind === "name" || type.kind === "tuple" || type.kind === "union" || type.kind === "mu") && type.captures === undefined;
const rollTarget = (aliases: Aliases, type: Type): Type => omitsCaptures(type) ? capturingAllocator(aliases, type) : type;

// Whether a thunk or handler holds anything from where it is made: a local value or a capability variable. One that holds nothing is static.
const capturesAnything = (term: Value | Comput, context: CheckContext): boolean => {
  const free = freeNames(term);
  const local = free.values.some((name) => context.values.has(name) && context.values.get(name) !== context.globals.get(name));
  return local || free.capabilities.some((name) => context.capabilities.has(name));
};

// What a thunk or handler needs to be built: when it captures anything, the variable `Alloc` it then captures too and that
// Alloc's evidence; and its body's demand, with the Alloc's added.
interface CellAllocation {
  readonly captured: readonly string[];
  readonly allocator?: string;
  readonly demand: EffectDemand;
}

const cellAllocation = (term: Value | Comput, context: CheckContext, scene: { readonly loc: Loc; readonly demand?: EffectDemand }): CellAllocation => {
  const { demand: held = noDemand } = scene;
  if (!capturesAnything(term, context)) {return { captured: [], demand: held };}
  const { demand, allocator } = requireAllocator(context, scene.loc);
  return { captured: [allocatorName], allocator, demand: combineDemands([held, demand]) };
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
  return { ...requireAllocator(context, roll.loc), type: capturingAllocator(context.aliases, roll.rolled) };
};

export { cellAllocation, omitsCaptures, rollTarget, rolledCell };
