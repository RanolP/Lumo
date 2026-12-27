// What the prover gathers from the linked modules: what a program lets it trust, and what the modules that write contracts
// Give other modules.
import type { EnumDefinition } from "#src/lumo/typing/types.ts";
import type { Invariant } from "#src/lumo/typing/elaborated.ts";
import type { Linked } from "#src/lumo/verify/program.ts";
import type { Promise_ } from "#src/lumo/verify/context.ts";
import type { Trusted } from "#src/lumo/verify/stable.ts";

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

// What the modules that write contracts give other modules, each module elaborated when first asked for: its fns' ensures
// And its structs' wheres.
const gathered = <Found>(modules: readonly string[], of: (module: string) => readonly (readonly [string, Found])[]): ((name: string) => Found | undefined) => {
  const found = new Map<string, Found>();
  const pending = [...modules];
  return (name) => {
    for (let module = pending.shift(); module !== undefined; module = pending.shift()) {
      for (const [key, value] of of(module)) { found.set(key, value); }
    }
    return found.get(name);
  };
};

const promisesOf = (linked: Linked, contracted: readonly string[]): ((name: string) => Promise_ | undefined) => gathered(contracted, (module) =>
  linked.elaborated(module).functions.flatMap((fn) => fn.contract === undefined ? [] : [[fn.binding.name, { signature: fn.signature, contract: fn.contract }] as const]));

const structName = (definition: EnumDefinition, module: string): string => `${definition.module ?? module}.${definition.name}`;

const invariantsOf = (linked: Linked, contracted: readonly string[]): ((name: string) => Invariant | undefined) => gathered(contracted, (module) =>
  linked.elaborated(module).invariants.map((invariant) => [structName(invariant.definition, module), invariant] as const));

// Whether a struct with a where can be made or changed outside its module, which then every module's proof is about. The
// Syntax tells, so that a module whose proof is kept is not elaborated.
const openStructs = (linked: Linked, contracted: readonly string[]): boolean => contracted.some((module) =>
  linked.parsed.get(module)?.declarations.some((declaration) => declaration.kind === "enumDeclaration" && declaration.where !== undefined && declaration.variants.some((variant) => variant.fields.kind !== "unitFields" && variant.fields.fields.some((field) => !field.priv))) === true);

export { invariantsOf, openStructs, promisesOf, structName, trustOf };
