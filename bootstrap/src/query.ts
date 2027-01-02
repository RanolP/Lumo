// Queries with effects (tooling.typ, 질의와 효과). A query is a pure computation named by its kind and a key that holds
// Every input it reads; what else it needs it asks of its surroundings, as questions whose answers are text. The compiler
// Only performs queries; a runtime handles them, and may keep a query's value with the questions it asked and their
// Answers, to give it back while every answer is the same (packages/lumo-cache). The compiler has no dependencies, so the
// Interface is declared here and handled there.
import type { RunReport } from "#src/egraph/runner.ts";
import { textHash } from "#src/text-hash.ts";

// A question a query asks of its surroundings.
interface Question { readonly kind: string; readonly key: string }

// The surroundings' answer to a question: what a query's caller provides, and asks again when it checks a kept value.
type Answer = (question: Question) => string;

interface Query<Value> {
  readonly kind: string;
  // Every input the computation reads, other than what it asks; the runtime hashes it.
  readonly key: string;
  readonly compute: (ask: Answer) => Value;
  // The value as text, for a store. A query without encode and decode, whose value is a structure of this process such as
  // A syntax tree with its walks, is kept only in memory.
  readonly encode?: (value: Value) => string;
  // The value from its encoding, or undefined when the text is not one, as an entry of an older format.
  readonly decode?: (text: string) => Value | undefined;
  // For a value kept only in memory, about how much memory it takes, in UTF-16 units as an encoding is counted; its key's
  // Length when not given.
  readonly size?: (value: Value) => number;
}

// What one e-graph pass did to a function as it computed (egraph/runner.ts): the pass of #[inline(always)] calls, or
// The rules of ltir.typ's 최적화.
interface OptimizationReport { readonly function: string; readonly pass: "always" | "rules"; readonly run: RunReport }

interface Queries {
  readonly hash: (text: string) => string;
  // The query's value: one kept, when every question it asked has the same answer now, else computed.
  readonly run: <Value>(query: Readonly<Query<Value>>, answer?: Answer) => Value;
  // Takes the report of each e-graph pass a computed optimization runs, as egglog reports a run; a tool that measures
  // The optimizer gives it, and a kept value reports nothing.
  readonly report?: (report: Readonly<OptimizationReport>) => void;
}

const unanswered: Answer = (question) => { throw new Error(`internal error: nothing answers ${question.kind} ${question.key}`); };

// Queries without a runtime: each one computes.
const computing: Queries = { hash: textHash, run: (query, answer = unanswered) => query.compute(answer) };

type Asked = readonly (readonly [Question, string])[];

/**
 * Queries kept in this process's memory, for as long as it runs: the handler of a tool with no store, as the compiler's
 * command line and its tests. A tool that runs long keeps them in a runtime, which bounds its memory.
 * @returns {Queries} The handler.
 */
const remembering = (): Queries => {
  const kept = new Map<string, { readonly value: unknown; readonly asked: Asked }>();
  const run = <Value>(query: Readonly<Query<Value>>, answer: Answer = unanswered): Value => {
    const id = textHash(`${query.kind}\0${query.key}`);
    const found = kept.get(id);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an id names one kind of query, whose values are Value
    if (found?.asked.every(([question, text]) => answer(question) === text) === true) { return found.value as Value; }
    const asked: (readonly [Question, string])[] = [];
    const value = query.compute((question) => { const text = answer(question); asked.push([question, text]); return text; });
    kept.set(id, { value, asked });
    return value;
  };
  return { hash: textHash, run };
};

export { computing, remembering, unanswered };
export type { Answer, OptimizationReport, Queries, Query, Question };
