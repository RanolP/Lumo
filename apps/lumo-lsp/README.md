# lumo-lsp

The Lumo language server: semantic highlighting, diagnostics (syntax errors, the type checker's first error and
lumo-lint's findings) and formatting, as the protocol layer over `packages/lumo-ide`. The design is in `docs/v0.1/tooling.typ`; `apps/zed-lumo` runs it in Zed.

```sh
apps/lumo-lsp/bin/lumo-lsp   # speaks LSP on stdin and stdout
```

The server parses each document on every change and answers highlighting and syntax diagnostics from that tree at once.
The type check runs in a worker thread 300 ms after typing stops, or at once on open and save; a newer edit stops a check
that is still running. A small package checks in well under a second; a large one such as `packages/langue` takes about
twenty seconds, since the bootstrap compiler re-elaborates the whole package every time.

Commands in this folder: `npm install` once, then `npm test`, `npm run lint`, `npm run typecheck`.
