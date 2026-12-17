// The machine's cache store as lumo-ide uses it (tooling.typ, 증분 검사): the compiler's cache, under the same digest vesta
// Uses, so an editor and a build share each module's lowering and each function's check; and the typed rules' findings,
// Under the compiler's digest and that of lumo-ide's own source.
import type { CompileCache } from "lumo-bootstrap/src/lumo/config.ts";
import { Memo } from "lumo-cache/src/memo.ts";
import { Store } from "lumo-cache/src/store.ts";
import { compilerDigest } from "vesta/src/toolchain.ts";
import { defaultCacheRoot } from "lumo-cache/src/location.ts";
import { keepParses } from "lumo-bootstrap/src/lumo/parse.ts";
import path from "node:path";
import { sha256 } from "lumo-cache/src/hash.ts";
import { treeDigest } from "lumo-cache/src/tree.ts";

// Both are Memos; the compiler's interface is all their users need.
interface Caches { readonly compile: CompileCache; readonly lint: CompileCache }

const ide = path.resolve(import.meta.dirname, "..");

/**
 * The caches in a store, or none when the store cannot be opened, as on a read-only disk: checking goes on without them.
 * Parses in this process are kept in the compiler's cache from then on.
 * @param {string} root - The store's directory; the machine's by default.
 * @returns {Promise<Caches | undefined>} The caches.
 */
const openCaches = async (root: string = defaultCacheRoot()): Promise<Caches | undefined> => {
  try {
    const store = await Store.open(root);
    const compiler = await compilerDigest(store);
    const rules = await treeDigest(store, ide, [path.join(ide, "src")]);
    const compile = new Memo(store, compiler);
    keepParses(compile);
    return { compile, lint: new Memo(store, sha256(`${compiler}\n${rules}`)) };
  } catch {
    return undefined;
  }
};

export { openCaches };
export type { Caches };
