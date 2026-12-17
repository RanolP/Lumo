// A step of a build as a query (tooling.typ, 질의와 효과): its tool, its arguments and the hashes of its input blobs name
// It; its value is the hash of each output blob. A step whose inputs come out of another's outputs is kept while those do,
// So a step that gives what it gave before leaves the steps after it kept.
import { type Canonical, encode } from "lumo-cache/src/hash.ts";
import type { Runtime } from "lumo-cache/src/runtime.ts";
import type { Store } from "lumo-cache/src/store.ts";

type Hashes = Readonly<Record<string, string>>;

interface Action {
  readonly kind: string;
  readonly label: string;
  // The digest of the code that runs the step, such as the compiler's sources or the zig binary.
  readonly tool: string;
  readonly args: Canonical;
  readonly inputs: Hashes;
  readonly run: (inputs: ReadonlyMap<string, Buffer>) => Promise<Readonly<Record<string, string | Uint8Array>>>;
}

const isHashes = (value: unknown): value is Hashes => typeof value === "object" && value !== null && Object.values(value).every((hash) => typeof hash === "string");

/**
 * Runs a step through the runtime, unless its outputs are kept.
 * @param {{ queries: Runtime, store: Store }} context - The runtime, and the store the blobs are in.
 * @param {Action} action - The step.
 * @returns {Promise<Hashes>} The hash of each output.
 */
const act = async ({ queries, store }: { readonly queries: Runtime; readonly store: Store }, action: Readonly<Action>): Promise<Hashes> => queries.runAsync({
  kind: action.kind, label: action.label, tool: action.tool, key: encode({ args: action.args, inputs: action.inputs }),
  encode: (outputs) => JSON.stringify(outputs), decode: (text) => { const value: unknown = JSON.parse(text); return isHashes(value) ? value : undefined; },
  references: (outputs) => Object.values(outputs),
  compute: async (): Promise<Hashes> => {
    const inputs = new Map(await Promise.all(Object.entries(action.inputs).map(async ([name, hash]): Promise<readonly [string, Buffer]> => [name, await store.get(hash)])));
    const produced = await action.run(inputs);
    return Object.fromEntries(await Promise.all(Object.entries(produced).map(async ([name, bytes]): Promise<readonly [string, string]> => [name, await store.put(bytes)])));
  },
});

export { act };
export type { Action, Hashes };
