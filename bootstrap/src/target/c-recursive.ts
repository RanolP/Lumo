import type { CEmission, CScope, CValue, Emitted, ReuseToken, TermOf } from "#src/target/c-block.ts";
import { address, storage, witness } from "#src/target/c-values.ts";
import { cellAllocator } from "#src/target/c-evidence.ts";
import { muLayout } from "#src/target/c-types.ts";
import { substitute } from "#src/types/substitute.ts";
import { writer } from "#src/target/c-block.ts";

// A roll builds a mu cell from the Alloc evidence it required, or from a reuse token an unroll of the same layout left;
// An unroll takes a cell apart, leaving its Block as a token when nothing else holds it.

const reusePointer = (tokens: readonly ReuseToken[], layout: string): string => {
  const token = tokens.at(0);
  if (token === undefined) {return "NULL";}
  const remaining = tokens.slice(1);
  const eligible = `__builtin_choose_expr((${token.layout}) == (${layout}), &${token.expression}, NULL)`;
  return remaining.length === 0 ? eligible : `(${eligible} != NULL && ${token.expression} != NULL ? &${token.expression} : ${reusePointer(remaining, layout)})`;
};
const recursiveCell = ({ kind, value, result, allocator }: { readonly kind: "roll" | "unroll"; readonly value: CValue; readonly result: CValue; readonly allocator?: string }, { scope, out }: Readonly<CEmission>): void => {
  const payload = kind === "roll" ? value.type : result.type;
  const table = witness(payload, { scope, out });
  const layout = muLayout(payload);
  if (kind === "unroll" && layout !== undefined && scope.reuseLayouts.size > 0) {
    const token = scope.reuse.add({ expression: scope.program.fresh("reuse"), layout, abortLabel: scope.abortLabel });
    const eligible = [...scope.reuseLayouts].map((allocation) => `(${layout}) == (${allocation})`).join(" || ");
    out.line(`${token.expression} = __builtin_choose_expr(${eligible}, lumo_unroll_reuse(${table}, ${address(result)}, ${value.expression}), (lumo_unroll(${table}, ${address(result)}, ${value.expression}), NULL));`);
  } else if (kind === "roll") {
    const reuse = layout === undefined ? "NULL" : reusePointer(scope.reuse.tokens.toReversed(), layout);
    out.line(`${result.expression} = lumo_roll(${cellAllocator(allocator, { scope, out })}, ${table}, ${address(value)}, ${reuse});`);
  } else {out.line(`lumo_unroll(${table}, ${address(result)}, ${value.expression});`);}
};
export const recursive = (node: TermOf<"roll" | "unroll">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const type = scope.program.types.lower(node.type);
  const payload = node.kind === "roll" && type.source.kind === "mu" ? scope.program.types.lower(substitute(type.source.body, new Map([[type.source.name, type.source]]))) : undefined;
  const value = out.take(scope.program.emitTerm(node.value, scope, payload));
  const result = storage(type, { scope, out }, node.kind);
  recursiveCell({ kind: node.kind, value, result, allocator: node.kind === "roll" ? node.allocator : undefined }, { scope, out });
  return out.done(result);
};
