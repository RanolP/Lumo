# lumo-lint

Lint and format Lumo code: the command line over `packages/lumo-ide`, which holds the rules and the formatter. The design
is in `docs/v0.1/tooling.typ`.

```sh
node apps/lumo-lint/src/cli.ts check [paths…]        # the lint rules; exits 1 on any warning or error
node apps/lumo-lint/src/cli.ts fmt [--check] [paths…] # format in place, or list the files that are not formatted
```

Without paths, both commands run on `src/` of the current directory. A file belongs to the package of the nearest
`vesta.toml` above it, and a file outside any package is a package of its own whose module is `main`.

| Rule | Kind | Finds |
|---|---|---|
| `naming` | syntax | functions, parameters, locals, fields and variants not in snake_case; types, caps and type parameters not in PascalCase |
| `let-and-return` | syntax | a block that ends in `let x = e; x` |
| `unused-binding` | typed | a local or parameter nothing reads; name it `_x` to keep it |
| `unused-mut` | typed | a name declared `mut` that nothing gives a new value |

Typed rules read the elaborated modules of the file's package and run only when it type checks. fmt changes only spaces:
two-space indentation per open bracket, one space after `,` and `:`, no trailing spaces, one line break at the end.

Commands in this folder: `npm test`, `npm run lint`, `npm run typecheck`.
