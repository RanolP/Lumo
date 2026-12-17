// A handler of queries for tests: it keeps each value encoded, as a runtime's store does, so a kept value is decoded
// Before it is given back, and it notes each query that computed, by kind.
import type { Answer, Queries, Question } from "#src/query.ts";
import { createHash } from "node:crypto";
import { unanswered } from "#src/query.ts";

interface Counted {
  readonly queries: Queries;
  // The keys of the queries of a kind that computed since the last reset.
  readonly ran: (kind: string) => readonly string[];
  readonly reset: () => void;
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

const counted = (): Counted => {
  const kept = new Map<string, { readonly text: string; readonly asked: readonly (readonly [Question, string])[] }>();
  let computed: (readonly [string, string])[] = [];
  const queries: Queries = {
    hash: sha256,
    run: (query, answer: Answer = unanswered) => {
      const id = sha256(`${query.kind}\0${query.key}`);
      const found = kept.get(id);
      const value = found?.asked.every(([question, text]) => answer(question) === text) === true ? query.decode(found.text) : undefined;
      if (value !== undefined) { return value; }
      computed.push([query.kind, query.key]);
      const asked: (readonly [Question, string])[] = [];
      const fresh = query.compute((question) => { const text = answer(question); asked.push([question, text]); return text; });
      kept.set(id, { text: query.encode(fresh), asked });
      return fresh;
    },
  };
  return { queries, ran: (kind) => computed.filter(([each]) => each === kind).map(([, key]) => key), reset: (): void => { computed = []; } };
};

export { counted };
