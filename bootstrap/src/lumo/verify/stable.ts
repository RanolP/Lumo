// The fns of a module that give the same value for the same inputs (lumo.typ, 증명에서의 fn).
import type { ElaboratedFunction, Expression } from "#src/lumo/typing/elaborated.ts";
import { integerMeaning, isBytesGet, isNot } from "#src/lumo/verify/core-ops.ts";
import type { Call } from "#src/lumo/verify/core-ops.ts";
import { children } from "#src/lumo/typing/elaborated.ts";

interface Trusted { readonly arithmetic: boolean; readonly bytes: boolean }

const stableCall = (call: Call, candidates: Readonly<ReadonlySet<string>>, trusted: Trusted): boolean => {
  if (call.callee.kind !== "reference") { return false; }
  if (trusted.arithmetic && integerMeaning(call) !== undefined) { return true; }
  return isNot(call) || (trusted.bytes && isBytesGet(call)) || (call.callee.binding.kind === "function" && candidates.has(call.callee.binding.name));
};

const stableExpression = (expression: Expression, candidates: Readonly<ReadonlySet<string>>, trusted: Trusted): boolean => {
  if (expression.kind === "closure" || expression.kind === "abort" || expression.kind === "assign" || (expression.kind === "block" && expression.chosen !== undefined)) { return false; }
  if (expression.kind === "call") {
    return stableCall(expression, candidates, trusted) && expression.arguments.every((argument) => stableExpression(argument.expression, candidates, trusted));
  }
  return children(expression).every((child) => stableExpression(child, candidates, trusted));
};

// Every fn of a module that might be stable, less those that call one that is not, until none does: fns that call each
// Other stay. Imported names those of the modules it sees that are.
const stableFunctions = (functions: readonly ElaboratedFunction[], trusted: Trusted, imported: Readonly<ReadonlySet<string>>): readonly string[] => {
  const candidates = new Map(functions.filter((fn) => fn.signature.effects.length === 0 && fn.signature.modes === undefined).map((fn) => [fn.binding.name, fn]));
  for (;;) {
    const names = new Set([...imported, ...candidates.keys()]);
    const unstable = [...candidates.values()].filter((fn) => !stableExpression(fn.body, names, trusted));
    if (unstable.length === 0) { return [...candidates.keys()]; }
    for (const fn of unstable) { candidates.delete(fn.binding.name); }
  }
};

export { stableFunctions };
export type { Trusted };
