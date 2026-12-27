/* oxlint-disable typescript/prefer-readonly-parameter-types -- the context is the proof so far */
// Asks the solver whether what is known where a goal stands implies it.
import type { Answer } from "#src/lumo/solver/solve.ts";
import type { Context } from "#src/lumo/verify/context.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import { print } from "#src/lumo/verify/print.ts";
import { solve } from "#src/lumo/solver/solve.ts";

type Failed = Extract<Answer, { readonly proved: false }>;

const decide = (context: Context, path: readonly Term[], goal: Term): Answer => {
  const facts = [...path, ...context.facts.map((fact): Term => fact.path.length === 0 ? fact.term : { kind: "implies", left: { kind: "and", args: fact.path }, right: fact.term })];
  return solve({ datas: context.sorts.datas(), facts, goal });
};

const inside = (term: Term): readonly Term[] => {
  if ("args" in term) { return term.args; }
  if ("arg" in term) { return [term.arg]; }
  return "left" in term ? [term.left, term.right] : [];
};
const mentions = (term: Term, symbols: Readonly<ReadonlySet<string>>): boolean => (term.kind === "apply" && symbols.has(term.symbol)) || inside(term).some((part) => mentions(part, symbols));

// Why a goal failed and what is known where it stands, less the ranges of types, as the end of a message.
// The facts that mention an unsaid symbol are left out.
const explain = (context: Context, path: readonly Term[], { answer, unsaid }: { readonly answer: Failed; readonly unsaid: Readonly<ReadonlySet<string>> }): { readonly why: string; readonly known: string } => {
  const here = [...path, ...context.facts.filter((fact) => !fact.range && fact.path.every((condition, index) => path[index] === condition)).map((fact) => fact.term)];
  const known = here.filter((term) => !mentions(term, unsaid));
  const listed = [...new Set(known.map((term) => print(term, context, true)))];
  return {
    why: answer.reason === "step limit" ? `is not decided: step limit reached after ${answer.steps} steps` : "is not established",
    known: `known there:${listed.map((fact) => `\n    ${fact}`).join("")}`,
  };
};

// A field of a value just built is the value it was built from.
const taken = (term: Term): Term => {
  if (term.kind !== "field") { return term; }
  const arg = taken(term.arg);
  return arg.kind === "construct" ? taken(arg.args[Number(term.field)] ?? { ...term, arg }) : { ...term, arg };
};
const root = (term: Term): Term => term.kind === "field" ? root(term.arg) : term;

// The value as the source writes it, when a name of the source leads to it, and where that name was last assigned.
const described = (context: Context, value: Term): { readonly value: string; readonly changed: Loc | undefined } => {
  const term = taken(value);
  const base = root(term);
  if (base.kind !== "apply" || !context.sources.has(base.symbol)) { return { value: "the value that", changed: undefined }; }
  return { value: `${print(term, context).replaceAll(/'+/gu, "")}, which`, changed: context.sources.get(base.symbol) };
};

interface Demand { readonly goal: Term; readonly name: string; readonly value: Term; readonly loc: Loc }

// Throws where a struct's value leaves unless its where holds there.
const demandWhere = (context: Context, path: readonly Term[], { goal, name, value, loc }: Demand): void => {
  const answer = decide(context, path, goal);
  if (answer.proved) { return; }
  const { why, known } = explain(context, path, { answer, unsaid: context.hidden });
  const { value: what, changed } = described(context, value);
  const assigned = changed === undefined ? "" : ` and was last assigned at ${context.program.written(changed)}`;
  throw new LumoSyntaxError(loc, `the where of ${name} ${why} for ${what} leaves at ${context.program.written(loc)}${assigned}; ${known}`);
};

export { decide, demandWhere, explain };
