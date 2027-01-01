// A step of a build as a query (tooling.typ, 질의와 효과): its tool, its arguments and the hashes of its input blobs name
// It; its value is the hash of each output blob. A step whose inputs come out of another's outputs is kept while those do,
// So a step that gives what it gave before leaves the steps after it kept.
import { type Canonical, encode } from "lumo-cache/src/hash.ts";
import type { Runtime } from "lumo-cache/src/runtime.ts";
import type { Store } from "lumo-cache/src/store.ts";

type Hashes = Readonly<Record<string, string>>;
type Produced = Readonly<Record<string, string | Uint8Array>>;

interface Action {
  readonly kind: string;
  readonly label: string;
  // The digest of the code that runs the step, such as the compiler's sources or the zig binary.
  readonly tool: string;
  readonly args: Canonical;
  readonly inputs: Hashes;
  readonly run: (inputs: ReadonlyMap<string, Buffer>) => Promise<Produced>;
}

// A step that gives a value beside its outputs, such as the checked program a printed one is: the value itself from a step
// That ran in this process, and `read` from the outputs of a kept one.
interface Step<Value> extends Omit<Action, "run"> {
  readonly run: (inputs: ReadonlyMap<string, Buffer>) => Promise<{ readonly outputs: Produced; readonly value: Value }>;
  readonly read: (outputs: Hashes) => Value;
}
interface Done<Value> { readonly outputs: Hashes; readonly value: Value }

const isHashes = (value: unknown): value is Hashes => typeof value === "object" && value !== null && Object.values(value).every((hash) => typeof hash === "string");

/**
 * Runs a step through the runtime, unless its outputs are kept.
 * @param {{ queries: Runtime, store: Store }} context - The runtime, and the store the blobs are in.
 * @param {Step} action - The step.
 * @returns {Promise<Done>} The hash of each output, and the value beside them.
 */
const step = async <Value>({ queries, store }: { readonly queries: Runtime; readonly store: Store }, action: Readonly<Step<Value>>): Promise<Done<Value>> => queries.runAsync<Done<Value>>({
  kind: action.kind, label: action.label, tool: action.tool, key: encode({ args: action.args, inputs: action.inputs }),
  encode: ({ outputs }) => JSON.stringify(outputs), decode: (text) => { const outputs: unknown = JSON.parse(text); return isHashes(outputs) ? { outputs, value: action.read(outputs) } : undefined; },
  references: ({ outputs }) => Object.values(outputs),
  compute: async (): Promise<Done<Value>> => {
    const inputs = new Map(await Promise.all(Object.entries(action.inputs).map(async ([name, hash]): Promise<readonly [string, Buffer]> => [name, await store.get(hash)])));
    const { outputs, value } = await action.run(inputs);
    return { outputs: Object.fromEntries(await Promise.all(Object.entries(outputs).map(async ([name, bytes]): Promise<readonly [string, string]> => [name, await store.put(bytes)]))), value };
  },
});

// A step that gives its outputs alone.
const act = async (context: { readonly queries: Runtime; readonly store: Store }, action: Readonly<Action>): Promise<Hashes> => {
  const { outputs } = await step(context, { ...action, read: () => undefined, run: async (inputs) => {
    const produced = await action.run(inputs);
    return { outputs: produced, value: undefined };
  } });
  return outputs;
};

export { act, step };
export type { Action, Hashes };
