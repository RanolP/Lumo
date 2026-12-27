// Proves every linked module's contracts, each after the modules it imports, so a callee's ensures is proved before any
// Caller takes it as a fact. A module's proof is a query under the key that names all its elaboration reads.
import { placed, placing } from "#src/lumo/anchors.ts";
import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import type { LinkOptions } from "#src/lumo/config.ts";
import type { Module } from "#src/lumo/syntax.ts";
import type { Promise_ } from "#src/lumo/verify/context.ts";
import type { Trusted } from "#src/lumo/verify/stable.ts";
import { ambient } from "#src/query.ts";
import { contractsIn } from "#src/lumo/contracts.ts";
import { stableFunctions } from "#src/lumo/verify/stable.ts";
import { threadModule } from "#src/lumo/lowering/threading.ts";
import { verifyModule } from "#src/lumo/verify/module.ts";

interface Linked {
  // The modules in the order they were checked.
  readonly order: readonly string[];
  readonly parsed: Readonly<ReadonlyMap<string, Module>>;
  readonly sources: Readonly<ReadonlyMap<string, string>>;
  readonly keys: Readonly<ReadonlyMap<string, string>>;
  readonly elaborated: (name: string) => ElaboratedModule;
  readonly options: LinkOptions;
}

// Core's caps that the meaning of its integer impls and of Bytes.get rests on: a with that names one gives it another
// Meaning, which every fn called under it inherits.
const arithmeticCaps: ReadonlySet<string> = new Set(["IntAdd", "IntSub", "IntMul", "IntDiv", "IntRem", "Compare"]);
const memoryCaps: ReadonlySet<string> = new Set(["Layout"]);

const names = (value: unknown, wanted: Readonly<ReadonlySet<string>>): boolean => {
  if (typeof value === "string") { return wanted.has(value); }
  return typeof value === "object" && value !== null && Object.values(value).some((item: unknown) => names(item, wanted));
};

const trustOf = ({ order, parsed }: Linked): Trusted => {
  const written = order.filter((name) => name !== "core").map((name) => parsed.get(name));
  return { arithmetic: !names(written, arithmeticCaps), bytes: !names(written, memoryCaps) };
};

// The ensures of the fns of the modules that write any, each module elaborated when one is first asked for.
const promisesOf = (linked: Linked, contracted: readonly string[]): ((name: string) => Promise_ | undefined) => {
  const found = new Map<string, Promise_>();
  const pending = [...contracted];
  return (name) => {
    for (let module = pending.shift(); module !== undefined; module = pending.shift()) {
      for (const fn of linked.elaborated(module).functions) {
        if (fn.contract !== undefined) { found.set(fn.binding.name, { signature: fn.signature, contract: fn.contract }); }
      }
    }
    return found.get(name);
  };
};

// Core's own proofs are about what its caps mean; a program that changes that takes nothing from them.
const verify = (linked: Linked, name: string, { contracted, trusted }: { readonly contracted: readonly string[]; readonly trusted: Trusted }): void => {
  const module = threadModule(linked.elaborated(name));
  const meant = trusted.arithmetic && trusted.bytes;
  const promised = promisesOf(linked, name === "core" || meant ? contracted : contracted.filter((other) => other !== "core"));
  verifyModule(module, { promised, trusted, stable: stableFunctions(module.functions, trusted) }, (loc) => {
    const place = placed(loc, name, linked.sources);
    return `${place.module === name ? "" : `${place.module} `}${place.loc.line}:${place.loc.column}`;
  });
};

const proveProgram = (linked: Linked): void => {
  const contracted = linked.order.filter((name) => contractsIn(linked.parsed.get(name), new Set()).length > 0);
  const program = trustOf(linked);
  const { queries = ambient } = linked.options;
  for (const name of contracted) {
    const trusted = name === "core" ? { arithmetic: true, bytes: true } : program;
    placing(name, linked.sources, () => {
      queries.run({
        kind: "lumo.proof", key: JSON.stringify([linked.keys.get(name), trusted]), encode: (value) => value, decode: (text) => text,
        compute: () => { verify(linked, name, { contracted, trusted }); return "proved"; },
      });
    });
  }
};

/**
 * Discharges every linked module's contracts, by options.prove when it is set, and otherwise by proving them, placing an
 * error in its module.
 * @param {Linked} linked - The checked modules.
 */
const proveContracts = (linked: Linked): void => {
  const { prove } = linked.options;
  if (prove === undefined) { proveProgram(linked); return; }
  for (const name of linked.order) {
    const module = linked.parsed.get(name);
    if (module !== undefined) { placing(name, linked.sources, () => { prove(module); }); }
  }
};

export { proveContracts };
