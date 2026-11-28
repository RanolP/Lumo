#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
mkdir -p "$here/out"
for f in "$here"/*.lmir; do
  mise -C "$root" exec -- node "$here/export.ts" "$f" "$here/out"
done
