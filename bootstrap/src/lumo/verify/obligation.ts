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

// Why a goal failed and what is known where it stands, less the ranges of types, as the end of a message.
const explain = (context: Context, path: readonly Term[], answer: Failed): { readonly why: string; readonly known: string } => {
  const known = [...path, ...context.facts.filter((fact) => !fact.range && fact.path.every((condition, index) => path[index] === condition)).map((fact) => fact.term)];
  const listed = [...new Set(known.map((term) => print(term, context, true)))];
  return {
    why: answer.reason === "step limit" ? `is not decided: step limit reached after ${answer.steps} steps` : "is not established",
    known: `known there:${listed.map((fact) => `\n    ${fact}`).join("")}`,
  };
};

// Throws where a struct's value leaves unless its where holds there.
const demandWhere = (context: Context, path: readonly Term[], { goal, name, loc }: { readonly goal: Term; readonly name: string; readonly loc: Loc }): void => {
  const answer = decide(context, path, goal);
  if (answer.proved) { return; }
  const { why, known } = explain(context, path, answer);
  throw new LumoSyntaxError(loc, `the where of ${name} ${why} for the value that leaves at ${context.program.written(loc)}; ${known}`);
};

export { decide, demandWhere, explain };
