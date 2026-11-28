import type { Comput, WithEntry, WithHandler, WithJoin } from "#src/syntax.ts";

// The handler entries of a with block, in written order; typed entries keep their own shape.
const handlersOf = <Entry extends { readonly kind: string }>(entries: readonly Entry[]): readonly Extract<Entry, { readonly kind: WithHandler["kind"] }>[] =>
  entries.filter((entry): entry is Extract<Entry, { readonly kind: WithHandler["kind"] }> => entry.kind === "handlerEntry");

const joinsOf = <Entry extends { readonly kind: string }>(entries: readonly Entry[]): readonly Extract<Entry, { readonly kind: WithJoin["kind"] }>[] =>
  entries.filter((entry): entry is Extract<Entry, { readonly kind: WithJoin["kind"] }> => entry.kind === "joinEntry");

// Every computation a block's entries hold: handler expressions and join bodies, in written order.
const entryComputs = (entries: readonly WithEntry[]): Comput[] => entries.map((entry) => entry.kind === "handlerEntry" ? entry.handler : entry.joinBody);

export { entryComputs, handlersOf, joinsOf };
