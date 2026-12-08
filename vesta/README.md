# vesta

Vesta builds Lumo programs through a content-addressed store. Each step (elaborate to LTIR, emit C or JS, `zig cc`, link) is an action keyed by the hash of its tool, arguments and input blobs, so an unchanged step never runs twice, on this machine or another.

```sh
node vesta/src/cli.ts build hello.lumo --target c --target c:aarch64-linux-musl --target js
node vesta/src/cli.ts run hello.lumo
node vesta/src/cli.ts why        # what the last build ran, and which input changed for each
node vesta/src/cli.ts build hello.lumo --check   # rebuild everything and fail on any output that differs
node vesta/src/cli.ts gc --max-mb 4096 --max-days 30
```

- Downstream actions key on the output hash of the actions before them. An edit that leaves LTIR unchanged (a comment, formatting) reruns elaboration only.
- The target first enters a key at C or JS emission. C emission depends only on the pointer width, so `x86_64` and `aarch64` share one C file.
- C actions run with no network and a fixed environment, in a private mount namespace where the action directory, zig's cache and zig itself sit at fixed paths under `/mnt`. Binaries are byte-identical across stores and checkouts. `--no-sandbox` builds without isolation, keyed apart because its outputs carry host paths.
- The store lives in `$VESTA_HOME`, else `$XDG_CACHE_HOME/vesta`, else `~/.cache/vesta`. Build outputs and the last trace go to `.vesta/` in the working directory.
