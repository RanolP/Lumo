import type { FunctionDeclaration, Program as LmirProgram } from "#src/syntax.ts";
import { checkAlways, inlineAlways } from "#src/optimize/always.ts";
import { isFunction, programOf } from "#src/optimize/program.ts";
import type { OptNode } from "#src/optimize/language.ts";
import type { Program } from "#src/optimize/rules.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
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

// The heads of the function's unnamed effects, which its body names by written form.
const ambientOf = (declaration: Readonly<FunctionDeclaration>): ReadonlySet<string> => new Set(declaration.effects.flatMap((effect) => effect.name === undefined ? [effect.capability] : []));

const optimizeFunction = (declaration: FunctionDeclaration, program: Program, reserved: Readonly<ReadonlySet<string>>): FunctionDeclaration => rewriteFunction(declaration, { rules: rules(program, ambientOf(declaration)), limits: { iterationLimit, nodeLimit }, cost: costOf(program) }, reserved);

// The target-independent optimizations of ltir.typ (최적화), run on checked LMIR before dup and drop are inserted.
const optimize = (program: LmirProgram, typed: TypedProgram): LmirProgram => {
  checkAlways(program);
  const rulesProgram = programOf(program, typed);
  const reserved = new Set(program.declarations.map((declaration) => declaration.name));
  return { declarations: program.declarations.map((declaration) => isFunction(declaration) ? optimizeFunction(inlineAlways(declaration, rulesProgram, reserved), rulesProgram, reserved) : declaration) };
};

export { optimize };
