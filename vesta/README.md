# vesta

Vesta builds Lumo programs through a content-addressed store. Each step (elaborate to LTIR, emit C or JS, `zig cc`, link) is an action keyed by the hash of its tool, arguments and input blobs, so an unchanged step never runs twice, on this machine or another.

```sh
node vesta/src/cli.ts build hello.lumo --target c --target c:aarch64-linux-musl --target js
node vesta/src/cli.ts run hello.lumo
node vesta/src/cli.ts why        # what the last build ran, and which input changed for each
node vesta/src/cli.ts build hello.lumo --check   # rebuild everything and fail on any output that differs
node vesta/src/cli.ts gc --max-mb 4096 --max-days 30
```

Without file arguments, vesta builds the package in the working directory:

```toml
# vesta.toml
[package]
name = "demo"
targets = ["c", "js"]   # used when no --target is given
```

Every `.lumo` file under `src/` outside a `#`-folder belongs to module `demo`, and each `#name` folder is module `demo.name`. A module's files are read as their concatenation in path order. Errors name the original file and line. The root module `demo` is the program, built to `.vesta/out/<target>/demo`. `import demo.util` gives a module the members of `demo.util` as `util.twice(x)`, `util.Color` and `util.Color.red`. A module rebuilds when any file of a module it reaches changes.

Dependencies follow Cargo's form, and their resolution follows Yarn Berry's split between what a manifest asks for and what it resolved to:

```toml
[dependencies]
util = { path = "../util" }
clock = { github = "owner/clock", tag = "v1" }            # or git = "https://…", with rev, tag or branch
mathx = { path = "../mathx", git = "https://github.com/owner/mathx" }
```

A dependency with both `path` and `git` uses the path in a local checkout and git once the depending package was itself fetched from git, as Cargo does with `path` and `version`. A path-only dependency inside a git package is an error. A dependency's modules join the build under its package name (`import clock`), and its own `vesta.toml` implements its caps.

`vesta.lock` records each package's descriptor (`git:https://…#tag=v1`), its resolution (`git:https://…#commit=<sha>`) and, for git, a checksum of its files. A build keeps the recorded commit while the descriptor is unchanged; `vesta update` resolves every descriptor again, and `vesta build --locked` fails instead of changing the lockfile. Each name has one source in the whole graph. Fetched commits live in the store under `git/<commit>`. Registries (`npm:`, `cargo:`, `maven:`) will be more protocols beside `path:` and `git:`.

Code outside Lumo implements caps. A cap that `main` requires, and that the runtime does not provide, needs an implementation for each target:

```toml
[caps.Out]              # cap Out of the root module
c = "native/out.c"      # one file or a list; defines lumo_extern_Out_show for `fn show`
js = "native/out.mjs"   # one self-contained module; exports `show`

[caps.util.Clock]       # cap Clock of module demo.util
js = "native/clock.mjs"
```

A target without an implementation stops the build with the line to add. On C, operation `op` of a root-module cap `Cap` is the function `lumo_extern_Cap_op`. A cap of another module uses its LTIR name, as in `lumo_extern__L4demo4util5Clock_now`. Only integers and `()` cross the boundary for now, and each C file is compiled alone with `lumo.h` beside it. On JS, vesta bundles the program and the cap modules into the one `.mjs` output.

- Downstream actions key on the output hash of the actions before them. An edit that leaves LTIR unchanged (a comment, formatting) reruns elaboration only.
- The target first enters a key at C or JS emission. C emission depends only on the pointer width, so `x86_64` and `aarch64` share one C file.
- C actions run with no network and a fixed environment, in a private mount namespace where the action directory, zig's cache and zig itself sit at fixed paths under `/mnt`. Binaries are byte-identical across stores and checkouts. `--no-sandbox` builds without isolation, keyed apart because its outputs carry host paths.
- The store lives in `$VESTA_HOME`, else `$XDG_CACHE_HOME/vesta`, else `~/.cache/vesta`. Build outputs and the last trace go to `.vesta/` in the working directory.
