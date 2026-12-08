import type { Canonical } from "#vesta/hash.ts";
import type { Store } from "#vesta/store.ts";
import { availableParallelism } from "node:os";
import { digest } from "#vesta/hash.ts";

type Hashes = Readonly<Record<string, string>>;

// One step of a build: a pure function of its tool, arguments and input blobs.
interface Action {
  readonly kind: string;
  readonly label: string;
  // The digest of the code that runs the action, such as the compiler sources or the zig binary.
  readonly tool: string;
  readonly args: Canonical;
  readonly inputs: Hashes;
  readonly run: (inputs: ReadonlyMap<string, Buffer>) => Promise<Readonly<Record<string, string | Uint8Array>>>;
}

interface TraceEntry {
  readonly label: string;
  readonly kind: string;
  readonly key: string;
  readonly tool: string;
  readonly args: Canonical;
  readonly inputs: Hashes;
  readonly outputs: Hashes;
  readonly cached: boolean;
  readonly reason: string;
}

// Why an action ran: what differs from the action of the same label in the previous build.
const explain = (action: Action, previous: TraceEntry | undefined): string => {
  if (previous === undefined) {return "first build of this action";}
  const changes = Object.keys({ ...action.inputs, ...previous.inputs }).toSorted()
    .filter((name) => action.inputs[name] !== previous.inputs[name])
    .map((name) => `input ${name} ${(previous.inputs[name] ?? "none").slice(0, 12)} -> ${(action.inputs[name] ?? "none").slice(0, 12)}`);
  if (action.tool !== previous.tool) {changes.push(`tool ${previous.tool.slice(0, 12)} -> ${action.tool.slice(0, 12)}`);}
  if (digest("args", action.args) !== digest("args", previous.args)) {changes.push(`arguments ${JSON.stringify(previous.args)} -> ${JSON.stringify(action.args)}`);}
  return changes.length === 0 ? "its result was not in the store (evicted or never stored)" : changes.join("; ");
};

/**
 * Runs actions through the store. An action whose key has a result is not run; dependents see output hashes, so an action that
 * reproduces an earlier output leaves everything after it cached. Actions start as soon as their inputs exist, which makes the
 * scheduler suspending: an action awaits the actions it needs.
 */
class Engine {
  public readonly trace: TraceEntry[] = [];
  private readonly store: Store;
  private readonly check: boolean;
  private readonly previous: ReadonlyMap<string, TraceEntry>;
  private readonly inflight = new Map<string, Promise<Hashes>>();
  private readonly waiting: (() => void)[] = [];
  private running = 0;
  private readonly slots = availableParallelism();

  public constructor(store: Store, options: { readonly check: boolean; readonly previous: readonly TraceEntry[] }) {
    this.store = store;
    this.check = options.check;
    this.previous = new Map(options.previous.map((entry) => [entry.label, entry]));
  }

  public async run(action: Action): Promise<Hashes> {
    const key = digest("action", { kind: action.kind, tool: action.tool, args: action.args, inputs: action.inputs });
    const started = this.inflight.get(key) ?? this.execute(action, key);
    this.inflight.set(key, started);
    const outputs = await started;
    return outputs;
  }

  private async execute(action: Action, key: string): Promise<Hashes> {
    const cached = await this.store.result(key);
    if (cached !== undefined && !this.check) {
      this.trace.push({ ...this.entry(action, key, cached.outputs), cached: true, reason: "" });
      return cached.outputs;
    }
    const inputs = new Map(await Promise.all(Object.entries(action.inputs).map(async ([name, hash]): Promise<readonly [string, Buffer]> => [name, await this.store.get(hash)])));
    const produced = await this.limited(async () => {
      const result = await action.run(inputs);
      return result;
    });
    const outputs = Object.fromEntries(await Promise.all(Object.entries(produced).map(async ([name, bytes]): Promise<readonly [string, string]> => [name, await this.store.put(bytes)])));
    if (cached !== undefined) {
      const differing = Object.keys(outputs).filter((name) => outputs[name] !== cached.outputs[name]);
      if (differing.length > 0) {throw new Error(`${action.label} is not reproducible: output ${differing.join(", ")} differs from the stored result`);}
    }
    await this.store.record(key, { outputs });
    this.trace.push({ ...this.entry(action, key, outputs), cached: false, reason: cached === undefined ? explain(action, this.previous.get(action.label)) : "re-run by --check; outputs matched" });
    return outputs;
  }

  private entry(action: Action, key: string, outputs: Hashes): Omit<TraceEntry, "cached" | "reason"> {
    return { label: action.label, kind: action.kind, key, tool: action.tool, args: action.args, inputs: action.inputs, outputs };
  }

  // At most one action per CPU runs its tool at a time.
  private async limited<Result>(work: () => Promise<Result>): Promise<Result> {
    if (this.running >= this.slots) {
      const { promise, resolve } = Promise.withResolvers<undefined>();
      this.waiting.push(() => {
        resolve(undefined);
      });
      await promise;
    }
    this.running += 1;
    try {
      const result = await work();
      return result;
    } finally {
      this.running -= 1;
      this.waiting.shift()?.();
    }
  }
}

export { type Action, Engine, type Hashes, type TraceEntry };
