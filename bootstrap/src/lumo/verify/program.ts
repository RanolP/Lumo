/* oxlint-disable import/max-dependencies -- this is where the parts of a proof meet */
// Proves every linked module's contracts, each after the modules it imports, so a callee's ensures is proved before any
// Caller takes it as a fact. A module's proof is a query under the key that names all its elaboration reads.
import { invariantsOf, openStructs, promisesOf, structName, trustOf } from "#src/lumo/verify/registry.ts";
import { placed, placing } from "#src/lumo/anchors.ts";
import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import type { LinkOptions } from "#src/lumo/config.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Module } from "#src/lumo/syntax.ts";
import type { Trusted } from "#src/lumo/verify/stable.ts";
import type { Type } from "#src/lumo/typing/types.ts";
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

// Core's own proofs are about what its caps mean; a program that changes that takes nothing from them.
const verify = (linked: Linked, name: string, { contracted, trusted }: { readonly contracted: readonly string[]; readonly trusted: Trusted }): void => {
  const module = threadModule(linked.elaborated(name));
  const meant = trusted.arithmetic && trusted.bytes;
  const promised = promisesOf(linked, name === "core" || meant ? contracted : contracted.filter((other) => other !== "core"));
  const invariants = invariantsOf(linked, contracted);
  verifyModule(module, {
    promised, trusted, stable: stableFunctions(module.functions, trusted),
    invariant: (type: Type) => type.kind === "enum" ? invariants(structName(type.definition, name)) : undefined,
    written: (loc: Loc) => {
      const place = placed(loc, name, linked.sources);
      return `${place.module === name ? "" : `${place.module} `}${place.loc.line}:${place.loc.column}`;
    },
  });
};

const proveProgram = (linked: Linked): void => {
  const contracted = linked.order.filter((name) => contractsIn(linked.parsed.get(name), new Set()).length > 0);
  const program = trustOf(linked);
  const open = openStructs(linked, contracted);
  const { queries = ambient } = linked.options;
  for (const name of linked.order.filter((module) => contracted.includes(module) || (open && module !== "core"))) {
    const trusted = name === "core" ? { arithmetic: true, bytes: true } : program;
    placing(name, linked.sources, () => {
      queries.run({
        kind: "lumo.proof", key: JSON.stringify([linked.keys.get(name), trusted, open]), encode: (value) => value, decode: (text) => text,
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
export type { Linked };
