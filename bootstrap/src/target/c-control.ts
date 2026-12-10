import type { CEmission, CScope, CValue, Emitted, TermOf } from "#src/target/c-block.ts";
import { bind, writer } from "#src/target/c-block.ts";
import { bindPattern, patternCondition } from "#src/target/c-pattern.ts";
import { drop, move, reuseDrops, storage } from "#src/target/c-values.ts";
import { contextLet } from "#src/target/c-tail.ts";
import { convert } from "#src/target/c-convert.ts";

const branchResult = (input: { readonly body: TermOf<"match">["cases"][number]["body"]; readonly result: CValue; readonly reuseOpen: number }, { scope, out }: Readonly<CEmission>): void => {
  const returned = out.take(scope.program.emitTerm(input.body, scope, input.result.type));
  move(input.result, convert(returned, input.result.type, { scope, out }), { scope, out });
  reuseDrops({ scope, out }, input.reuseOpen);
};
const plainLet = (node: TermOf<"let">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const reuseOpen = scope.reuse.tokens.length;
  const value = out.take(scope.program.emitTerm(node.value, scope));
  if (node.name === "_") {drop(value, { scope, out });}
  const current = node.name === "_" ? scope : bind(scope, node.name, value);
  const returned = out.take(scope.program.emitTerm(node.body, current, scope.program.types.lower(node.type)));
  reuseDrops({ scope, out }, reuseOpen);
  return out.done(returned);
};
export const letTerm = (node: TermOf<"let">, scope: Readonly<CScope>): Emitted => contextLet(node, scope, letTerm) ?? plainLet(node, scope);
export const match = (node: TermOf<"match">, scope: Readonly<CScope>): Emitted => {
  const out = writer(), reuseOpen = scope.reuse.tokens.length;
  const value = out.take(scope.program.emitTerm(node.value, scope));
  const result = storage(scope.program.types.lower(node.type), { scope, out }, "match");
  for (const [index, branch] of node.cases.entries()) {
    out.line(`${index === 0 ? "if" : "else if"} (${patternCondition(branch.pattern, value, { scope, out })}) {`);
    const current = bindPattern(branch.pattern, value, { scope, out });
    branchResult({ body: branch.body, result, reuseOpen }, { scope: current, out });
    out.line("}");
  }
  out.line('else { assert(!"non-exhaustive LTIR match"); }');
  return out.done(result);
};
