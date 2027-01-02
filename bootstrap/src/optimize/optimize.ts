import type { FunctionDeclaration, Program as LmirProgram } from "#src/syntax.ts";
import type { Queries, Reserved } from "#src/optimize/optimize-cache.ts";
import { Reach, optimizeCached } from "#src/optimize/optimize-cache.ts";
import { checkAlways, inlineAlways } from "#src/optimize/always.ts";
import { isFunction, programOf } from "#src/optimize/program.ts";
import type { NormalizeReport } from "#src/optimize/normalize.ts";
import type { OptimizationReport } from "#src/query.ts";
import type { Pass } from "#src/optimize/pass.ts";
import type { Program } from "#src/optimize/rules.ts";
import { rewriteFunction } from "#src/optimize/pass.ts";
import { rules } from "#src/optimize/rules.ts";

// The nodes a function's graph may reach before inlining stops.
const nodeLimit = 10_000;

const optimizeFunction = (declaration: FunctionDeclaration, program: Program, { reserved, report }: Readonly<Pick<Pass, "report"> & { readonly reserved: Reserved }>): FunctionDeclaration => rewriteFunction(declaration, { rules: rules(program), nodeLimit, encoding: program.encoding, report }, reserved);

// The target-independent optimizations of ltir.typ (최적화), run on checked LMIR before dup and drop are inserted. Each
// Function's optimization is a query (optimize-cache.ts).
const optimize = (program: LmirProgram, queries: Queries): LmirProgram => {
  checkAlways(program);
  const rulesProgram = programOf(program);
  const reserved = new Set(program.declarations.map((declaration) => declaration.name));
  const reporting = (name: string, pass: OptimizationReport["pass"]) => (run: NormalizeReport): void => { queries.report?.({ function: name, pass, run }); };
  const optimized = (declaration: FunctionDeclaration) => (names: Reserved): FunctionDeclaration => optimizeFunction(inlineAlways(declaration, rulesProgram, { reserved: names, report: reporting(declaration.name, "always") }), rulesProgram, { reserved: names, report: reporting(declaration.name, "rules") });
  const reach = new Reach(program, queries);
  return { declarations: program.declarations.map((declaration) => {
    if (!isFunction(declaration)) { return declaration; }
    return optimizeCached(declaration, { queries, reach, reserved, optimize: optimized(declaration) });
  }) };
};

export { optimize };
