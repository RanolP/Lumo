import { deflateSync, inflateSync } from "node:zlib";
import type { Store } from "#cache/store.ts";
import { digest, sha256 } from "#cache/hash.ts";

// How much text the memory layer keeps in front of the disk, in UTF-16 units, as gopls keeps 100 MB.
const defaultMemory = 32 * 1024 * 1024;

interface Counts { hits: number; misses: number }

/**
 * Results a tool computed, by what they were computed from: a value is found by its kind, the tool's digest and a key,
 * which the caller builds from hashes of the inputs. Values are compressed blobs in the store, so every process on the
 * machine shares them; the most recently used also stay in memory. It is synchronous, for the compiler in mid-link.
 */
class Memo {
  public readonly hash = (text: string): string => sha256(text);
  private readonly store: Store;
  private readonly tool: string;
  private readonly memory = new Map<string, string>();
  private readonly limit: number;
  private held = 0;
  private readonly counts = new Map<string, Counts>();

  public constructor(store: Store, tool: string, limit: number = defaultMemory) {
    this.store = store;
    this.tool = tool;
    this.limit = limit;
  }

  public readonly get = (kind: string, key: string): string | undefined => {
    const id = this.id(kind, key);
    const value = this.memory.get(id) ?? this.read(id);
    this.count(kind, value !== undefined);
    if (value !== undefined) {this.remember(id, value);}
    return value;
  };

  public readonly set = (kind: string, key: string, value: string): void => {
    const id = this.id(kind, key);
    this.store.recordSync(id, { outputs: { value: this.store.putSync(deflateSync(value)) } });
    this.remember(id, value);
  };

  // How many lookups of each kind were found and how many were not, since this memo was made.
  public statistics(): Readonly<Record<string, Readonly<Counts>>> {
    return Object.fromEntries(this.counts);
  }

  private id(kind: string, key: string): string {
    return digest("memo", { kind, tool: this.tool, key });
  }

  private read(id: string): string | undefined {
    const hash = this.store.resultSync(id)?.outputs.value;
    const bytes = hash === undefined ? undefined : this.store.getSync(hash);
    return bytes === undefined ? undefined : inflateSync(bytes).toString("utf8");
  }

  private remember(id: string, value: string): void {
    const known = this.memory.get(id);
    if (known !== undefined) {
      this.memory.delete(id);
      this.held -= known.length;
    }
    this.memory.set(id, value);
    this.held += value.length;
    for (const [oldest, text] of this.memory) {
      if (this.held <= this.limit) {break;}
      this.memory.delete(oldest);
      this.held -= text.length;
    }
  }

  private count(kind: string, hit: boolean): void {
    const counts = this.counts.get(kind) ?? { hits: 0, misses: 0 };
    if (hit) {counts.hits += 1;} else {counts.misses += 1;}
    this.counts.set(kind, counts);
  }
}

export { Memo };
