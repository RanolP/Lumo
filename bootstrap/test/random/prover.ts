/* oxlint-disable eslint/max-statements, eslint/sort-imports, eslint/init-declarations, eslint/no-empty-function, node/no-top-level-await, typescript/no-unsafe-assignment -- a test helper that reads core once and skips the real prover while elaborating */
// Proves each fn of one module on its own, with the prover the compiler runs, each taking the ensures of those before it.
import type { ElaboratedFunction, ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Promise_ } from "#src/lumo/verify/context.ts";
import { linkLmir } from "#src/link.ts";
import { readCore } from "#src/core-files.ts";
import { remembering } from "#src/query.ts";
import { stableFunctions } from "#src/lumo/verify/stable.ts";
import { threadModule } from "#src/lumo/lowering/threading.ts";
import { verifyModule } from "#src/lumo/verify/module.ts";

const core = await readCore();
const queries = remembering();
const trusted = { arithmetic: true, bytes: true };

const elaborated = (source: string): ElaboratedModule => {
  let found: (() => ElaboratedModule) | undefined;
  linkLmir([{ name: "demo", package: "demo", source }, { name: "core", package: "core", source: core }], "demo", {
    queries,
    observe: (name, _key, module) => { if (name === "demo") { found = module; } },
    prove: () => {},
  });
  if (found === undefined) { throw new Error("internal error: demo was not checked"); }
  return found();
};

// The fns of a source in the order written, each proved by a call that says whether it was accepted.
const prover = (source: string): { readonly count: number; readonly prove: (index: number, contracted: boolean) => boolean } => {
  // A caller reads a promise off the fn as written, as verify/registry.ts does, and the proof reads it threaded.
  const written = elaborated(source);
  const module = threadModule(written);
  const promised = new Map<string, Promise_>();
  const stable = new Set(stableFunctions(module.functions, trusted, new Set()));
  const invariants = new Map(module.invariants.map((invariant) => [invariant.definition.name, invariant]));
  const prove = (index: number, contracted: boolean): boolean => {
    const found: ElaboratedFunction = module.functions[index];
    const { contract, ...bare } = found;
    const fn: ElaboratedFunction = contracted && contract !== undefined ? { ...bare, contract } : bare;
    const { name } = fn.binding;
    if (fn.contract !== undefined) { promised.set(name, { signature: written.functions[index].signature, contract: fn.contract }); }
    try {
      verifyModule({ ...module, functions: [fn] }, {
        promised: (wanted) => promised.get(wanted), stable, trusted,
        invariant: (type) => type.kind === "enum" ? invariants.get(type.definition.name) : undefined,
        written: ({ line, column }) => `${line}:${column}`,
      });
      return true;
    } catch (error) {
      if (!(error instanceof LumoSyntaxError)) { throw error; }
      promised.delete(name);
      return false;
    }
  };
  return { count: module.functions.length, prove };
};

export { prover };
