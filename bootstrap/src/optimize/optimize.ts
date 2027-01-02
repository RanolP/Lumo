import type { FunctionDeclaration, Program as LmirProgram } from "#src/syntax.ts";
import type { Queries, Reserved } from "#src/optimize/optimize-cache.ts";
import { Reach, optimizeCached } from "#src/optimize/optimize-cache.ts";
import { checkAlways, inlineAlways } from "#src/optimize/always.ts";
import { isFunction, programOf } from "#src/optimize/program.ts";
import type { OptNode } from "#src/optimize/language.ts";
import type { OptimizationReport } from "#src/query.ts";
import type { Pass } from "#src/optimize/pass.ts";
import type { Program } from "#src/optimize/rules.ts";
import type { RunReport } from "#src/egraph/runner.ts";
import { nodeChildren } from "#src/optimize/language.ts";
import { rewriteFunction } from "#src/optimize/pass.ts";
import { rules } from "#src/optimize/rules.ts";

const iterationLimit = 12;
const nodeLimit = 10_000;

// Run-time weights: installing a handler allocates its evidence; a call or perform jumps; a known global call can be inlined.
const handlerInstallCost = 30;
const indirectCallCost = 10;
const globalCallCost = 20;
const performCost = 10;
const cellCost = 2;
// A call R2 can inline costs more than any body it inlines, so extraction always takes the inlined body.
const inlinableCallCost = 1000;

const callCost = (program: Program, source: Readonly<Extract<OptNode["source"], { readonly kind: "call" }>>): number => {
  if (source.callee.kind !== "name") { return indirectCallCost; }
  return program.inlinable(source.callee.name) === undefined ? globalCallCost : inlinableCallCost;
};

const ownCost = (program: Program, node: Readonly<OptNode>): number => {
  const { source } = node;
  if (source.kind === "with") { return source.entries.some((entry) => entry.kind === "handlerEntry") ? handlerInstallCost : 1; }
  if (source.kind === "call") { return callCost(program, source); }
  if (source.kind === "perform") { return performCost; }
  if (source.kind === "thunk" || source.kind === "roll") { return nodeChildren(node).length > 0 ? cellCost : 1; }
  return 1;
};

// Cost of a term in the extracted program: what runs, weighted by what costs at run time.
const costOf = (program: Program) => (node: Readonly<OptNode>, childCosts: readonly number[]): number => {
  let total = ownCost(program, node);
  for (const child of childCosts) { total += child; }
  return total;
};

const optimizeFunction = (declaration: FunctionDeclaration, program: Program, { reserved, report }: Readonly<Pick<Pass, "report"> & { readonly reserved: Reserved }>): FunctionDeclaration => rewriteFunction(declaration, { rules: rules(program), limits: { iterationLimit, nodeLimit }, encoding: program.encoding, cost: costOf(program), report }, reserved);

// The target-independent optimizations of ltir.typ (최적화), run on checked LMIR before dup and drop are inserted. Each
// Function's optimization is a query (optimize-cache.ts).
const optimize = (program: LmirProgram, queries: Queries): LmirProgram => {
  checkAlways(program);
  const rulesProgram = programOf(program);
  const reserved = new Set(program.declarations.map((declaration) => declaration.name));
  const reporting = (name: string, pass: OptimizationReport["pass"]) => (run: RunReport): void => { queries.report?.({ function: name, pass, run }); };
  const optimized = (declaration: FunctionDeclaration) => (names: Reserved): FunctionDeclaration => optimizeFunction(inlineAlways(declaration, rulesProgram, { reserved: names, report: reporting(declaration.name, "always") }), rulesProgram, { reserved: names, report: reporting(declaration.name, "rules") });
  const reach = new Reach(program, queries);
  return { declarations: program.declarations.map((declaration) => {
    if (!isFunction(declaration)) { return declaration; }
    return optimizeCached(declaration, { queries, reach, reserved, optimize: optimized(declaration) });
  }) };
};

export { optimize };
