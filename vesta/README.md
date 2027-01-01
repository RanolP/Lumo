# vesta

Vesta builds Lumo programs through a content-addressed store. Each step (elaborate to LTIR, emit C or JS, `zig cc`, link) is an action keyed by the hash of its tool, arguments and input blobs, so an unchanged step never runs twice, on this machine or another.

```sh
node vesta/src/cli.ts build hello.lumo --target c --target c:aarch64-linux-musl --target js
node vesta/src/cli.ts run hello.lumo
node vesta/src/cli.ts run hello.lumo -- .name in.json   # what follows -- is the program's std.cli Args
node vesta/src/cli.ts test       # run the #[test] fns of the package's modules
node vesta/src/cli.ts why        # what the last build ran, and which input changed for each
node vesta/src/cli.ts build hello.lumo --check   # rebuild everything and fail on any output that differs
node vesta/src/cli.ts gc --max-mb 4096 --max-days 30
```

Without file arguments, vesta builds the package in the working directory:

```toml
# vesta.toml
[package]
name = "demo"
targets = ["c", "ts", "js", "js:dts"]   # used when no --target is given
```

Every `.lumo` file under `src/` outside a `#`-folder belongs to module `demo`, and each `#name` folder is module `demo.name`. A module's files are read as their concatenation in path order. Errors name the original file and line. Vesta builds `demo`, the root program, under `.vesta/out/`. `import demo.util` gives a module the members of `demo.util` as `util.twice(x)`, `util.Color` and `util.Color.red`. A module rebuilds when any file of a module it reaches changes.

Every program links `core`, the library in `lib/core` that ships with the toolchain, so no package may be named `core`. Its types (`Bool`, `Ordering`) are in scope everywhere without an import, and `import core` reaches its functions, as in `core.not(b)`. The program keeps only the core declarations it reaches, and an edit to core reruns elaboration like an edit to any module.

`vesta test` builds each module of the package that declares `#[test]` fns as a program of its own, with the main `lumo test` makes (lumo.typ, std.test), and runs it on the first target. It prints the module's name above its report and exits 1 when a test failed, or 101 when one trapped. Such a module cannot declare `main`, so the tests of a program live in its submodules.

`node vesta/test/all.ts` runs every suite of this repository but bootstrap's side by side, as many at once as the machine has cores and memory for: `vesta test` in each package under version control that declares `#[test]` fns, and `node --test` in each TypeScript package. It needs `npm ci` in those packages and prints what failed.

Dependencies follow Cargo's form, and their resolution follows Yarn Berry's split between what a manifest asks for and what it resolved to:

```toml
[dependencies]
util = { path = "../util" }
clock = { github = "owner/clock", tag = "v1" }            # or git = "https://…", with rev, tag or branch
mathx = { path = "../mathx", git = "https://github.com/owner/mathx" }
```

A dependency with both `path` and `git` uses the path in a local checkout. Inside a package fetched from git, a path that stays in the same repository resolves within the checkout, as both Cargo and Yarn do; a path that leaves it falls back to `git`, or fails without one. A dependency's modules join the build under its package name (`import clock`), and its own `vesta.toml` implements its caps.

`vesta.lock` takes the best of both lockfiles. Like `Cargo.lock`, it has one `[[package]]` per resolved package, the root included, with dependency edges by name; an edge carries the resolution only when the graph holds that name twice. Like `yarn.lock`, each entry lists the descriptors that resolved to it, so descriptors that reach the same commit share one package. A git package's checksum names its format (`tree1/…`), so a new hashing scheme re-verifies instead of failing, and a lockfile with Git merge conflicts keeps both sides' pins and is rewritten clean. A build keeps the recorded resolution while a descriptor is unchanged; `vesta update [name...]` resolves again, and `vesta build --locked` fails instead of changing the lockfile.

A dependency key must be the package's name unless the entry says otherwise, as in Cargo: `early = { git = "…", tag = "v0", package = "clock" }` imports clock as `early`. One name may come from two sources, and each dependent sees its own; the copies' LTIR names carry a hash of their resolution. As with Cargo's `links`, a package that implements caps in C may come from only one source. Registries (`npm:`, `cargo:`, `maven:`) will be more protocols beside `path:` and `git:`.

Code outside Lumo implements caps. A cap that `main` requires, and that the runtime does not provide, needs an implementation for each target:

```toml
[caps.Out]              # cap Out of the root module
c = "native/out.c"      # one file or a list; defines lumo_extern_Out_show for `fn show`
js = "native/out.mjs"   # one self-contained module; exports `show`

[caps.util.Clock]       # cap Clock of module demo.util
js = "native/clock.mjs"
```

A target without an implementation stops the build with the line to add. On C, operation `op` of a root-module cap `Cap` is the function `lumo_extern_Cap_op`. A cap of another module uses its LTIR name, as in `lumo_extern__L4demo4util5Clock_now`. Only integers and `()` cross the boundary for now, and each C file is compiled alone with `lumo.h` beside it.

The `ts`, `js`, and `js:dts` targets all use the `.mjs` cap modules from the `js` entries. For package `demo`, `ts` writes `.vesta/out/ts/demo.ts` and `js` writes `.vesta/out/js/demo.mjs`. The `js:dts` target writes both `demo.mjs` and its TypeScript declarations `demo.d.mts` in `.vesta/out/js-dts/`.

- Downstream actions key on the output hash of the actions before them. An edit that leaves LTIR unchanged (a comment, formatting) reruns elaboration only.
- The target first enters a key at C or JS emission. C emission depends only on the pointer width, so `x86_64` and `aarch64` share one C file.
- C actions run with no network and a fixed environment, in a private mount namespace where the action directory, zig's cache and zig itself sit at fixed paths under `/mnt`. Binaries are byte-identical across stores and checkouts. `--no-sandbox` builds without isolation, keyed apart because its outputs carry host paths.
- The store is Lumo's machine-wide cache (`packages/lumo-cache`): `$LUMO_CACHE`, else `$XDG_CACHE_HOME/lumo` or `~/.cache/lumo`, `~/Library/Caches/lumo` on macOS and `%LOCALAPPDATA%\lumo\cache` on Windows. lumo-lint and lumo-lsp share it. Build outputs and the last trace go to `.vesta/` in the working directory.
