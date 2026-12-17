# lumo-cache

The machine-wide, content-addressed cache that vesta, lumo-lint and lumo-lsp share (tooling.typ).

- `hash.ts`: canonical JSON and the SHA-256 digests that name keys and blobs.
- `store.ts`: blobs named by their hash, action results by their key, and a SQLite index of when each was last used,
  which collection evicts by.
- `engine.ts`: runs actions through the store; an action whose key has a result does not run, and dependents key on output
  hashes, so an action that reproduces an earlier output leaves everything after it cached.

Commands in this folder: `npm install` once, then `npm test`, `npm run lint`, `npm run typecheck`.
