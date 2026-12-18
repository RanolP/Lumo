# zed-lumo

A Zed extension for Lumo. It starts `apps/lumo-lsp` for `.lumo` files; there is no tree-sitter grammar yet, so the
colors come from the server's semantic tokens.

1. Run `npm install` in `apps/lumo-lsp` (and once in `apps/lumo-lint`, `bootstrap` and `vesta` if they have no
   `node_modules`). The server needs a Node that strips TypeScript types (22.18 or later) on `PATH`.
2. In Zed, run `zed: install dev extension` and choose this folder. Zed builds it with Rust, which needs the
   `wasm32-wasip2` target (`rustup target add wasm32-wasip2`).
3. Turn on semantic tokens for Lumo in Zed's settings:

```json
{ "languages": { "Lumo": { "semantic_tokens": "full" } } }
```

The extension runs, in this order: `lsp.lumo-lsp.binary` from Zed's settings; `apps/lumo-lsp/src/main.ts` with
`node` when the open folder is the Lumo repository; a `lumo-lsp` on `PATH` (`npm link` in `apps/lumo-lsp` puts it there).

```json
{ "lsp": { "lumo-lsp": { "binary": { "path": "/path/to/Lumo/apps/lumo-lsp/bin/lumo-lsp" } } } }
```
