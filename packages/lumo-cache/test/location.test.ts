import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { cacheRoot, formerStoreNotice, formerVestaStore } from "#cache/location.ts";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const home = "/home/u";

await test("LUMO_CACHE wins on every platform", () => {
  assert.equal(cacheRoot({ env: { LUMO_CACHE: "/c", XDG_CACHE_HOME: "/x" }, platform: "darwin", home }), "/c");
});

await test("each platform has its own cache directory", () => {
  assert.equal(cacheRoot({ env: {}, platform: "linux", home }), "/home/u/.cache/lumo");
  assert.equal(cacheRoot({ env: { XDG_CACHE_HOME: "/x" }, platform: "linux", home }), "/x/lumo");
  assert.equal(cacheRoot({ env: { XDG_CACHE_HOME: "/x" }, platform: "darwin", home }), "/home/u/Library/Caches/lumo");
  assert.equal(cacheRoot({ env: { LOCALAPPDATA: "/l" }, platform: "win32", home }), path.join("/l", "lumo", "cache"));
});

await test("a store left by vesta is found so it can be pointed out", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumo-cache-"));
  try {
    assert.equal(await formerVestaStore({ env: { XDG_CACHE_HOME: directory }, platform: "linux", home }), undefined);
    await mkdir(path.join(directory, "vesta"));
    await writeFile(path.join(directory, "vesta", "index.sqlite"), "");
    const place = { env: { XDG_CACHE_HOME: directory }, platform: "linux", home } as const;
    assert.equal(await formerVestaStore(place), path.join(directory, "vesta"));
    const root = path.join(directory, "lumo");
    assert.match(await formerStoreNotice(place, root) ?? "", /is no longer read and can be deleted$/u);
    assert.equal(await formerStoreNotice(place, root), undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
