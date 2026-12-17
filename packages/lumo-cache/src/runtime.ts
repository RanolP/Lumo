// The runtime that handles queries (tooling.typ, 질의와 효과): the compiler's synchronous ones, and vesta's asynchronous
// Ones that run outside tools. A query's value is kept in the store with the questions it asked and the hashes of their
// Answers; it is given back only while asking each question again gives the same answer. The most recently used values
// Also stay in memory, and a query that ran in this process is not run again in it.
import type { Answer, Queries, Query, Question } from "lumo-bootstrap/src/query.ts";
import { deflateSync, inflateSync } from "node:zlib";
import { digest, sha256 } from "#cache/hash.ts";
import type { Store } from "#cache/store.ts";
import { availableParallelism } from "node:os";
import { unanswered } from "lumo-bootstrap/src/query.ts";

// How much text the memory layer keeps, in UTF-16 units, as gopls keeps 100 MB.
const defaultMemory = 32 * 1024 * 1024;

// Each question a computation asked, with the hash of its answer.
type Asked = readonly (readonly [string, string, string])[];

// What a query carries besides its computation: a label puts it in the trace; a tool other than the runtime's names the
// Code that runs it; references are blob hashes the value names, which must still be in the store for it to be used.
interface Described<Value> {
  readonly label?: string;
  readonly tool?: string;
  readonly references?: (value: Value) => readonly string[];
}

type SyncQuery<Value> = Readonly<Query<Value>> & Described<Value>;

// A query whose value is kept in the store as text.
type StoredQuery<Value> = SyncQuery<Value> & Pick<AsyncQuery<Value>, "decode" | "encode">;

interface AsyncQuery<Value> extends Described<Value> {
  readonly kind: string;
  readonly key: string;
  readonly compute: (ask: Answer) => Promise<Value>;
  readonly encode: (value: Value) => string;
  readonly decode: (text: string) => Value | undefined;
}

interface TraceEntry {
  readonly label: string;
  readonly kind: string;
  readonly id: string;
  readonly key: string;
  readonly cached: boolean;
  readonly reason: string;
}

interface Counts { hits: number; misses: number }

interface Kept { readonly text: string; readonly asked: Asked }

// A value in memory, decoded once, with the questions it asked and how much memory it is counted as: its encoding's
// Length, or for a value kept only in memory, its key's.
interface Remembered { readonly value: unknown; readonly asked: Asked; readonly size: number }

interface Options { readonly check?: boolean; readonly previous?: readonly TraceEntry[]; readonly memory?: number }

const isKept = (value: unknown): value is Kept => typeof value === "object" && value !== null && "text" in value && typeof value.text === "string" && "asked" in value && Array.isArray(value.asked);

// One field of a key as JSON.
const shown = (record: object, field: string): string => JSON.stringify(Object.entries(record).find(([name]) => name === field)?.[1] ?? null);

// The differences between two keys, field by field when both are JSON objects.
const changes = (before: string, after: string): string => {
  const parsed = [before, after].map((text): unknown => { try { return JSON.parse(text); } catch { return undefined; } });
  const [old, now] = parsed;
  if (typeof old !== "object" || old === null || typeof now !== "object" || now === null) { return "its key changed"; }
  const fields = Object.keys({ ...old, ...now }).toSorted();
  return fields.filter((field) => shown(old, field) !== shown(now, field)).map((field) => `${field} ${shown(old, field).slice(0, 80)} -> ${shown(now, field).slice(0, 80)}`).join("; ");
};

// Why a labeled query ran: what differs from the query of the same label in the previous run.
const explain = (key: string, previous: TraceEntry | undefined, asked: boolean): string => {
  if (previous === undefined) { return "first run of this query"; }
  if (previous.key !== key) { return changes(previous.key, key); }
  return asked ? "an answer it asked for changed, or its value was not in the store" : "its value was not in the store (evicted or never stored)";
};

/**
 * Handles queries through a store: one store for every process on the machine, and memory in front of it.
 */
class Runtime implements Queries {
  public readonly hash = (text: string): string => sha256(text);
  public readonly trace: TraceEntry[] = [];
  readonly #store: Store;
  readonly #tool: string;
  readonly #check: boolean;
  readonly #previous: ReadonlyMap<string, TraceEntry>;
  readonly #memory = new Map<string, Remembered>();
  readonly #limit: number;
  #held = 0;
  readonly #counts = new Map<string, Counts>();
  readonly #inflight = new Map<string, Promise<string>>();
  readonly #waiting: (() => void)[] = [];
  #running = 0;
  readonly #slots = availableParallelism();

  public constructor(store: Store, tool: string, options: Options = {}) {
    this.#store = store;
    this.#tool = tool;
    this.#check = options.check ?? false;
    this.#previous = new Map((options.previous ?? []).map((entry) => [entry.label, entry]));
    this.#limit = options.memory ?? defaultMemory;
  }

  public readonly run = <Value>(query: SyncQuery<Value>, answer: Answer = unanswered): Value => {
    const id = this.#id(query);
    if (!isStored(query)) { return this.#transient(query, id, answer); }
    const remembered = this.#remembered<Value>(id, answer);
    if (remembered !== undefined && !this.#check) { return this.#hit(query, id, remembered); }
    const stored = remembered === undefined ? this.#stored(query, id, answer, this.#store.resultSync(id)) : undefined;
    if (stored !== undefined && !this.#check) { return this.#hit(query, id, stored); }
    const { value, asked } = recording(answer, query.compute);
    this.#keep(query, id, { value, asked, encoded: query.encode(value) }, remembered ?? stored);
    return value;
  };

  public readonly runAsync = async <Value>(query: AsyncQuery<Value>, answer: Answer = unanswered): Promise<Value> => {
    const id = this.#id(query);
    const started = this.#inflight.get(id) ?? this.#execute(query, id, answer);
    this.#inflight.set(id, started);
    const value = query.decode(await started);
    if (value === undefined) { throw new Error(`internal error: ${query.label ?? query.kind} does not decode its own value`); }
    return value;
  };

  // How many queries of each kind were found kept and how many ran, since this runtime was made.
  public statistics(): Readonly<Record<string, Readonly<Counts>>> {
    return Object.fromEntries(this.#counts);
  }

  async #execute<Value>(query: AsyncQuery<Value>, id: string, answer: Answer): Promise<string> {
    const remembered = this.#remembered<Value>(id, answer);
    if (remembered !== undefined && !this.#check) { return query.encode(this.#hit(query, id, remembered)); }
    const stored = remembered === undefined ? this.#stored(query, id, answer, await this.#store.result(id)) : undefined;
    if (stored !== undefined && !this.#check) { return query.encode(this.#hit(query, id, stored)); }
    const asked = new Map<string, readonly [string, string, string]>();
    const value = await this.#limited(async () => query.compute(asking(answer, asked)));
    const encoded = query.encode(value);
    this.#keep(query, id, { value, asked: [...asked.values()], encoded }, remembered ?? stored);
    return encoded;
  }

  // A query kept only in memory: neither the store nor a check sees it.
  #transient<Value>(query: SyncQuery<Value>, id: string, answer: Answer): Value {
    const remembered = this.#remembered<Value>(id, answer);
    if (remembered !== undefined) { return this.#hit(query, id, remembered); }
    const { value, asked } = recording(answer, query.compute);
    this.#remember(id, { value, asked, size: query.size?.(value) ?? query.key.length });
    this.#count(query.kind, false);
    return value;
  }

  #id(query: Readonly<Pick<AsyncQuery<unknown>, "key" | "kind" | "tool">>): string {
    return digest("query", { kind: query.kind, tool: query.tool ?? this.#tool, key: sha256(query.key) });
  }

  // A value in memory whose questions have the same answers now.
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- an id names one kind of query, whose values are Value
  #remembered<Value>(id: string, answer: Answer): Value | undefined {
    const found = this.#memory.get(id);
    if (found === undefined || !answered(found.asked, answer)) { return undefined; }
    this.#remember(id, found);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an id names one kind of query, whose values are Value
    return found.value as Value;
  }

  // A value in the store whose questions have the same answers now, and whose references are still stored.
  #stored<Value>(query: Readonly<Pick<AsyncQuery<Value>, "decode">>, id: string, answer: Answer, result: { readonly outputs: Readonly<Record<string, string>> } | undefined): Value | undefined {
    const blob = result?.outputs.entry;
    const bytes = blob === undefined ? undefined : this.#store.getSync(blob);
    const kept: unknown = bytes === undefined ? undefined : JSON.parse(inflateSync(bytes).toString("utf8"));
    if (!isKept(kept) || !answered(kept.asked, answer)) { return undefined; }
    const value = query.decode(kept.text);
    if (value !== undefined) { this.#remember(id, { value, asked: kept.asked, size: kept.text.length }); }
    return value;
  }

  #hit<Value>(query: Readonly<Pick<AsyncQuery<Value>, "key" | "kind" | "label">>, id: string, value: Value): Value {
    this.#count(query.kind, true);
    if (query.label !== undefined) { this.trace.push({ label: query.label, kind: query.kind, id, key: query.key, cached: true, reason: "" }); }
    return value;
  }

  #keep<Value>(query: Readonly<Described<Value> & Pick<AsyncQuery<Value>, "decode" | "encode" | "key" | "kind">>, id: string, computed: { readonly value: Value; readonly asked: Asked; readonly encoded: string }, before: Value | undefined): void {
    if (before !== undefined && query.encode(before) !== computed.encoded) { throw new Error(`${query.label ?? query.kind} is not reproducible: its value differs from the kept one`); }
    const references = query.references?.(computed.value) ?? [];
    const entry = this.#store.putSync(deflateSync(JSON.stringify({ text: computed.encoded, asked: computed.asked })));
    this.#store.recordSync(id, { outputs: { entry, ...Object.fromEntries(references.map((hash, index) => [`reference${index}`, hash])) } });
    this.#remember(id, { value: computed.value, asked: computed.asked, size: computed.encoded.length });
    this.#count(query.kind, false);
    if (query.label !== undefined) { this.trace.push({ label: query.label, kind: query.kind, id, key: query.key, cached: false, reason: before === undefined ? explain(query.key, this.#previous.get(query.label), computed.asked.length > 0) : "run again by --check; its value matched" }); }
  }

  #remember(id: string, kept: Remembered): void {
    const known = this.#memory.get(id);
    if (known !== undefined) { this.#held -= known.size; }
    this.#memory.delete(id);
    this.#memory.set(id, kept);
    this.#held += kept.size;
    for (const [oldest, { size }] of this.#memory) {
      if (this.#held <= this.#limit) { break; }
      this.#memory.delete(oldest);
      this.#held -= size;
    }
  }

  #count(kind: string, hit: boolean): void {
    const counts = this.#counts.get(kind) ?? { hits: 0, misses: 0 };
    if (hit) { counts.hits += 1; } else { counts.misses += 1; }
    this.#counts.set(kind, counts);
  }

  // At most one asynchronous query per CPU computes at a time.
  async #limited<Result>(work: () => Promise<Result>): Promise<Result> {
    if (this.#running >= this.#slots) {
      const { promise, resolve } = Promise.withResolvers<undefined>();
      this.#waiting.push(() => { resolve(undefined); });
      await promise;
    }
    this.#running += 1;
    try {
      const result = await work();
      return result;
    } finally {
      this.#running -= 1;
      this.#waiting.shift()?.();
    }
  }
}

// Whether a query's value is kept in the store, which needs its encoding.
const isStored = <Value>(query: SyncQuery<Value>): query is StoredQuery<Value> => query.encode !== undefined && query.decode !== undefined;

// Whether every question has, now, the answer it had.
const answered = (asked: Asked, answer: Answer): boolean => asked.every(([kind, key, hash]) => sha256(answer({ kind, key })) === hash);

// The answer, noting each question and the hash of its answer.
const asking = (answer: Answer, asked: Map<string, readonly [string, string, string]>): Answer => (question: Question): string => {
  const text = answer(question);
  asked.set(JSON.stringify([question.kind, question.key]), [question.kind, question.key, sha256(text)]);
  return text;
};

const recording = <Value>(answer: Answer, compute: (ask: Answer) => Value): { readonly value: Value; readonly asked: Asked } => {
  const asked = new Map<string, readonly [string, string, string]>();
  const value = compute(asking(answer, asked));
  return { value, asked: [...asked.values()] };
};

export { Runtime };
export type { AsyncQuery, SyncQuery, TraceEntry };
