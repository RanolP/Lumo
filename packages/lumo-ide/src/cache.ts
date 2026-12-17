// The machine's store as lumo-ide uses it (tooling.typ, 질의와 효과): a runtime for the compiler's queries, under the same
// Digest vesta uses, so an editor and a build share them; and one for the typed rules' findings, under the compiler's
// Digest and that of lumo-ide's own source.
import { collectLimits, defaultCacheRoot } from "lumo-cache/src/location.ts";
import type { Queries } from "lumo-bootstrap/src/query.ts";
import { Runtime } from "lumo-cache/src/runtime.ts";
import { Store } from "lumo-cache/src/store.ts";
import { compilerDigest } from "vesta/src/toolchain.ts";
import path from "node:path";
import { sha256 } from "lumo-cache/src/hash.ts";
import { treeDigest } from "lumo-cache/src/tree.ts";

interface Caches { readonly compile: Queries; readonly lint: Queries }

const ide = path.resolve(import.meta.dirname, "..");

// Once a day the store is collected in the background (tooling.typ, 캐시 저장소). The editor's and lumo-lint's runtimes read
// Synchronously, which take an entry collected meanwhile as a miss; a collection that fails leaves the store as it was.
const collectQuietly = async (store: Readonly<Store>): Promise<void> => {
  try {
    await store.collectIfDue(collectLimits);
  } catch {
    // Nothing is lost: the store is only bigger until the next collection.
  }
};

/**
 * The runtimes over a store, or none when the store cannot be opened, as on a read-only disk: checking goes on without them.
 * @param {string} root - The store's directory; the machine's by default.
 * @returns {Promise<Caches | undefined>} The runtimes.
 */
const openCaches = async (root: string = defaultCacheRoot()): Promise<Caches | undefined> => {
  try {
    const store = await Store.open(root);
    // oxlint-disable-next-line no-void -- the collection runs in the background, and handles its own failure
    void collectQuietly(store);
    const compiler = await compilerDigest(store);
    const rules = await treeDigest(store, ide, [path.join(ide, "src")]);
    return { compile: new Runtime(store, compiler), lint: new Runtime(store, sha256(`${compiler}\n${rules}`)) };
  } catch {
    return undefined;
  }
};

export { openCaches };
export type { Caches };
