# lumo-cache

The machine-wide, content-addressed cache that vesta, lumo-lint and lumo-lsp share (tooling.typ).

- `hash.ts`: canonical JSON and the SHA-256 digests that name keys and blobs.
- `store.ts`: blobs named by their hash, action results by their key, and a SQLite index of when each was last used,
  which collection evicts by.
- `runtime.ts`: handles queries (bootstrap's `src/query.ts`), the compiler's synchronous ones and vesta's asynchronous
  ones, through the store: a value is kept with the questions its computation asked and the hashes of their answers, and
  is used again only while every answer is the same. A query keyed by another's output that gives what it gave before
  leaves everything after it kept.
- `location.ts`, `tree.ts`: where the store lives, and the digest of a source tree that names a tool.

Commands in this folder: `npm install` once, then `npm test`, `npm run lint`, `npm run typecheck`.
