import type { FunctionDeclaration, Program as LmirProgram } from "#src/syntax.ts";
import { alwaysRefusals, walk } from "#src/optimize/program.ts";
import type { Pass } from "#src/optimize/pass.ts";
import type { Program } from "#src/optimize/rules.ts";
import type { Reserved } from "#src/optimize/decode.ts";
import type { Term } from "#src/optimize/language.ts";
import { alwaysRules } from "#src/optimize/rules.ts";
import { fail } from "#src/diagnostic.ts";
import { rewriteFunction } from "#src/optimize/pass.ts";

type Call = Extract<Term, { readonly kind: "call" }>;

// The direct calls of #[inline(always)] functions in a term.
const alwaysCalls = (term: Term, program: Program): readonly Call[] => {
  const found: Call[] = [];
  walk(term, (inner) => { if (inner.kind === "call" && inner.callee.kind === "name" && program.always(inner.callee.name)) { found.push(inner); } });
  return found;
};

// Every #[inline(always)] fn can be inlined somewhere: none is recursive or takes what R2 cannot let-bind.
const checkAlways = (program: LmirProgram): void => {
  const refused = alwaysRefusals(program).at(0);
  if (refused === undefined) { return; }
  const [declaration, reason] = refused;
  fail(declaration.loc, `fn ${declaration.source?.replace("::", ".") ?? declaration.name} is #[inline(always)] but cannot be inlined: ${reason}`);
};

// Inlines every direct call of an #[inline(always)] function, without the limits of the other rules: those functions
// Are outside any recursive cycle, so inlining them ends. A call R2 still cannot inline is an error.
const inlineAlways = (declaration: FunctionDeclaration, program: Program, { reserved, report }: Readonly<Pick<Pass, "report"> & { readonly reserved: Reserved }>): FunctionDeclaration => {
  if (alwaysCalls(declaration.body, program).length === 0) { return declaration; }
  const inlined = rewriteFunction(declaration, { rules: alwaysRules(program), nodeLimit: Number.POSITIVE_INFINITY, encoding: program.encoding, report }, reserved);
  const left = alwaysCalls(inlined.body, program).at(0);
  if (left?.callee.kind === "name") {
    const name = program.inlinable(left.callee.name)?.source?.replace("::", ".") ?? left.callee.name;
    fail(left.loc, `cannot inline this call of ${name}, which is #[inline(always)]: its body uses a capability the optimizer cannot follow, it builds a heap cell where the call hands Alloc by another name, or its result may hold a locality its signature does not write`);
  }
  return inlined;
};

export { checkAlways, inlineAlways };
