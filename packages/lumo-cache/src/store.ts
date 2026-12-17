import { chmod, copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sha256 } from "#cache/hash.ts";

// What an action produced: each named output as the hash of a blob in the store.
interface ActionResult { readonly outputs: Readonly<Record<string, string>> }
interface CollectOptions { readonly maxBytes: number; readonly maxAgeMilliseconds: number }
interface Collected { readonly removed: number; readonly freedBytes: number }
interface Row { readonly kind: string; readonly id: string; readonly size: number; readonly last_used: number }

const statTrustMilliseconds = 2000;
// How often a tool collects the store on its own.
const collectEveryMilliseconds = 24 * 60 * 60 * 1000;

const isActionResult = (value: unknown): value is ActionResult => {
  if (typeof value !== "object" || value === null || !("outputs" in value)) {return false;}
  const { outputs } = value;
  return typeof outputs === "object" && outputs !== null && Object.values(outputs).every((hash) => typeof hash === "string" && /^[\da-f]{64}$/u.test(hash));
};
const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && "kind" in value && "id" in value && "size" in value && "last_used" in value;

/**
 * A content-addressed store: blobs named by the SHA-256 of their bytes, and action results that map an action key to blob hashes.
 * A SQLite index records when each entry was last used, so collection evicts the least recently used first.
 */
class Store {
  public readonly root: string;
  private readonly index: DatabaseSync;
  // Entries whose last use this process already recorded: as gopls does, a read records its use once, not every time.
  private readonly touched = new Set<string>();
  // Uses not yet written to the index: they are written together, in one transaction, once the work that read them yields,
  // So that a compiler reading a thousand entries in one synchronous run does not commit a thousand times.
  private pending: (readonly [string, string, number | undefined])[] = [];

  private constructor(root: string, index: DatabaseSync) {
    this.root = root;
    this.index = index;
  }

  public static async open(root: string): Promise<Store> {
    await mkdir(path.join(root, "tmp"), { recursive: true });
    const index = new DatabaseSync(path.join(root, "index.sqlite"));
    index.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 10000; CREATE TABLE IF NOT EXISTS entries (kind TEXT NOT NULL, id TEXT NOT NULL, size INTEGER NOT NULL, last_used INTEGER NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime INTEGER NOT NULL, inode INTEGER NOT NULL, hash TEXT NOT NULL) WITHOUT ROWID;");
    return new Store(root, index);
  }

  public close(): void {
    this.flush();
    this.index.close();
  }

  public async put(bytes: string | Uint8Array): Promise<string> {
    const hash = sha256(bytes);
    const file = this.blobPath(hash);
    if (!await exists(file)) {await this.atomicWrite(file, bytes);}
    this.touch("blob", hash, typeof bytes === "string" ? Buffer.byteLength(bytes) : bytes.byteLength);
    return hash;
  }

  // Bytes are checked against their name on every read, so a corrupt or tampered blob is dropped instead of used.
  public async get(hash: string): Promise<Buffer> {
    const file = this.blobPath(hash);
    const bytes = await readFile(file);
    if (sha256(bytes) !== hash) {
      await rm(file, { force: true });
      throw new Error(`store blob ${hash} was corrupt and has been removed`);
    }
    this.touch("blob", hash, bytes.byteLength);
    return bytes;
  }

  // As put, for callers that cannot wait, such as the compiler in the middle of linking.
  public putSync(bytes: string | Uint8Array): string {
    const hash = sha256(bytes);
    const file = this.blobPath(hash);
    if (!existsSync(file)) {this.atomicWriteSync(file, bytes);}
    this.touch("blob", hash, typeof bytes === "string" ? Buffer.byteLength(bytes) : bytes.byteLength);
    return hash;
  }

  // As get, but a blob that is missing or corrupt is undefined: a cache miss.
  public getSync(hash: string): Buffer | undefined {
    const file = this.blobPath(hash);
    if (!existsSync(file)) {return undefined;}
    const bytes = readFileSync(file);
    if (sha256(bytes) !== hash) {
      rmSync(file, { force: true });
      return undefined;
    }
    this.touch("blob", hash, bytes.byteLength);
    return bytes;
  }

  public resultSync(key: string): ActionResult | undefined {
    const file = this.resultPath(key);
    if (!existsSync(file)) {return undefined;}
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isActionResult(parsed) || Object.values(parsed.outputs).some((hash) => !existsSync(this.blobPath(hash)))) {return undefined;}
    this.touch("result", key, 0);
    return parsed;
  }

  public recordSync(key: string, result: ActionResult): void {
    this.atomicWriteSync(this.resultPath(key), `${JSON.stringify(result)}\n`);
    this.touch("result", key, 0);
  }

  public async text(hash: string): Promise<string> {
    const bytes = await this.get(hash);
    return bytes.toString("utf8");
  }

  // A result whose blobs were collected counts as a miss, so the action runs again.
  public async result(key: string): Promise<ActionResult | undefined> {
    const file = this.resultPath(key);
    if (!await exists(file)) {return undefined;}
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    if (!isActionResult(parsed)) {return undefined;}
    const present = await Promise.all(Object.values(parsed.outputs).map(async (hash) => {
      const found = await exists(this.blobPath(hash));
      return found;
    }));
    if (present.includes(false)) {return undefined;}
    this.touch("result", key, 0);
    for (const hash of Object.values(parsed.outputs)) {this.touch("blob", hash, undefined);}
    return parsed;
  }

  public async record(key: string, result: ActionResult): Promise<void> {
    await this.atomicWrite(this.resultPath(key), `${JSON.stringify(result)}\n`);
    this.touch("result", key, 0);
  }

  // Copies a blob out of the store, as a reflink where the file system has them; a hard link would let edits change the store.
  public async materialize(hash: string, destination: string, executable = false): Promise<void> {
    await mkdir(path.dirname(destination), { recursive: true });
    const temporary = `${destination}.${randomUUID()}.tmp`;
    await copyFile(this.blobPath(hash), temporary, constants.COPYFILE_FICLONE);
    await chmod(temporary, executable ? 0o755 : 0o644);
    await rename(temporary, destination);
  }

  // A file's content hash. Size, mtime and inode only say when the hash may be reused, and a file modified within the last
  // two seconds is always read again, because another write in the same mtime tick would not change its stat.
  public async fileHash(file: string): Promise<string> {
    const info = await stat(file, { bigint: true });
    const mtime = Number(info.mtimeMs);
    const known = this.index.prepare("SELECT hash FROM files WHERE path = ? AND size = ? AND mtime = ? AND inode = ?").get(file, Number(info.size), mtime, Number(info.ino));
    if (typeof known?.hash === "string" && Date.now() - mtime > statTrustMilliseconds) {return known.hash;}
    const hash = sha256(await readFile(file));
    this.index.prepare("INSERT INTO files (path, size, mtime, inode, hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT (path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, inode = excluded.inode, hash = excluded.hash").run(file, Number(info.size), mtime, Number(info.ino), hash);
    return hash;
  }

  public blobPath(hash: string): string {
    return path.join(this.root, "blobs", hash.slice(0, 2), hash);
  }

  // Evicts entries unused for longer than the age limit, then the least recently used until the store fits the size limit.
  public async collect({ maxBytes, maxAgeMilliseconds }: CollectOptions): Promise<Collected> {
    this.flush();
    const cutoff = Date.now() - maxAgeMilliseconds;
    const rows = this.index.prepare("SELECT kind, id, size, last_used FROM entries ORDER BY last_used ASC").all().filter((row) => isRow(row));
    let total = rows.reduce((sum, row) => sum + row.size, 0);
    const stale = rows.filter((row) => {
      const evict = row.last_used < cutoff || total > maxBytes;
      if (evict) {total -= row.size;}
      return evict;
    });
    await Promise.all(stale.map(async (row) => {
      await rm(row.kind === "blob" ? this.blobPath(row.id) : this.resultPath(row.id), { force: true });
    }));
    const remove = this.index.prepare("DELETE FROM entries WHERE kind = ? AND id = ?");
    for (const row of stale) {remove.run(row.kind, row.id);}
    return { removed: stale.length, freedBytes: stale.reduce((sum, row) => sum + row.size, 0) };
  }

  // Collects the store as collect does, unless it was collected within the last day: a marker in the store says when, and
  // Is written before collecting, so processes that start together collect once.
  public async collectIfDue(limits: CollectOptions): Promise<Collected | undefined> {
    const marker = path.join(this.root, "collected");
    const last = await stat(marker).then((info) => info.mtimeMs, () => 0);
    if (Date.now() - last < collectEveryMilliseconds) {return undefined;}
    await writeFile(marker, `${new Date().toISOString()}\n`);
    const collected = await this.collect(limits);
    return collected;
  }

  private resultPath(key: string): string {
    return path.join(this.root, "results", key.slice(0, 2), `${key}.json`);
  }

  private touch(kind: string, id: string, size: number | undefined): void {
    const entry = `${kind}:${id}`;
    if (this.touched.has(entry)) {return;}
    if (size !== undefined) {this.touched.add(entry);}
    if (this.pending.length === 0) {setImmediate(() => { this.flush(); });}
    this.pending.push([kind, id, size]);
  }

  private flush(): void {
    const rows = this.pending;
    this.pending = [];
    if (rows.length === 0 || !this.index.isOpen) {return;}
    const now = Date.now();
    const used = this.index.prepare("UPDATE entries SET last_used = ? WHERE kind = ? AND id = ?");
    const added = this.index.prepare("INSERT INTO entries (kind, id, size, last_used) VALUES (?, ?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET last_used = excluded.last_used");
    this.index.exec("BEGIN");
    try {
      for (const [kind, id, size] of rows) {
        if (size === undefined) {used.run(now, kind, id);} else {added.run(kind, id, size, now);}
      }
      this.index.exec("COMMIT");
    } catch (error) {
      this.index.exec("ROLLBACK");
      throw error;
    }
  }

  private atomicWriteSync(file: string, bytes: string | Uint8Array): void {
    mkdirSync(path.dirname(file), { recursive: true });
    const temporary = path.join(this.root, "tmp", randomUUID());
    writeFileSync(temporary, bytes);
    renameSync(temporary, file);
  }

  private async atomicWrite(file: string, bytes: string | Uint8Array): Promise<void> {
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = path.join(this.root, "tmp", randomUUID());
    await writeFile(temporary, bytes);
    await rename(temporary, file);
  }
}

const exists = async (file: string): Promise<boolean> => {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
};

export { type ActionResult, type Collected, Store, exists };
