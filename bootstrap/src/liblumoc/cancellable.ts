// Every piece of the compiler's work is a query, so a handler that asks before each one whether to stop is all that stopping
// Takes: the compiler has no part for it, and what was finished stays kept, since a query is kept only whole.
import type { Answer, Queries, Query } from "#src/query.ts";

class CancelledError extends Error {
  public constructor() {
    super("the compilation was cancelled");
    this.name = "CancelledError";
  }
}

/**
 * Queries that stop: the call that runs them throws CancelledError.
 * @param {Queries} queries - The handler that runs them otherwise.
 * @param {() => boolean} stopped - Whether to stop, asked before each query, such as a flag in memory another thread shares.
 * @returns {Queries} The handler.
 */
const cancellable = (queries: Queries, stopped: () => boolean): Queries => ({
  hash: queries.hash,
  run: <Value>(query: Readonly<Query<Value>>, answer?: Answer): Value => {
    if (stopped()) { throw new CancelledError(); }
    return queries.run(query, answer);
  },
});

export { CancelledError, cancellable };
