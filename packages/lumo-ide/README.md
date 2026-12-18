# lumo-ide

Editor analysis of Lumo code, independent of any protocol: lumo-lint's CLI and lumo-lsp are thin layers over it, as
rust-analyzer's `ide` crate is under its LSP (tooling.typ).

- `text.ts`, `syntax.ts`, `module-text.ts`: positions, the lossless tree of a file, and a module's joined text.
- `project.ts`: the workspace: packages by their `vesta.toml`, with open documents over the files on disk.
- `check.ts`, `analyze.ts`, `rules/`: type checking a file's package, and the lint rules on the syntax pass and the typed pass.
- `fmt.ts`: the formatter. `highlight.ts`: highlighted spans of a tree, kinds named as LSP's semantic token types.

Commands in this folder: `npm install` once, then `npm test`, `npm run lint`, `npm run typecheck`.
