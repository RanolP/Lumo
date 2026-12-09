import type { CapabilityType, ImplDefinition, Type, TypeInference } from "#src/lumo/typing/types.ts";
import { fail, typeName } from "#src/lumo/typing/types.ts";
import type { ChosenImpl } from "#src/lumo/syntax.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Requirement } from "#src/lumo/typing/resolve.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { sameInputs } from "#src/lumo/typing/associated.ts";

type Inference = Readonly<InstanceType<typeof TypeInference>>;
// Where a with is written: its scope, the enclosing function's requirements and the withs around it, innermost first.
interface Around { readonly environment: Scope; readonly effects: readonly Type[]; readonly chosen?: Requirement["chosen"] }

// The named impl a path names: `descending` in this module or core, or `util.descending` in a module it imports. An
// Unnamed impl is known only by its hidden name, which a with may not choose.
const namedImpl = ({ path, loc }: Readonly<ChosenImpl>, environment: Scope): ImplDefinition => {
  const name = path.at(-1) ?? "";
  const [first, ...rest] = path;
  const modules = rest.length === 0 ? [environment, environment.options.prelude] : [rest.length === 1 ? environment.imported(first) : undefined];
  const impls = modules.flatMap((module) => module === undefined ? [] : [...module.impls.values()]);
  const found = impls.find((impl) => impl.name === name);
  if (found !== undefined) { return found; }
  const hidden = new Set(modules.map((module) => module?.options.naming?.global(name) ?? name));
  return fail(loc, impls.some((impl) => impl.name === undefined && hidden.has(impl.global)) ? `impl ${path.join(".")} is unnamed; a with chooses only a named impl` : `unknown impl ${path.join(".")}`);
};

// The instance a binding writes, `PartialOrd[i64]`; associated types it leaves unwritten are inferred.
const writtenInstance = ({ instance, loc }: Readonly<ChosenImpl>, environment: Scope, inference: Inference): CapabilityType => {
  const resolved = environment.resolveEffect(instance, environment, { fill: (parameter) => inference.instantiate([parameter], loc).get(parameter) ?? parameter });
  return resolved.kind === "capability" ? resolved : fail(loc, "a with chooses an impl for a cap instance, such as PartialOrd[i64]");
};

// A with's own requirement: each written instance, met by the named impl chosen for it and nothing else, whose bounds are
// Met where the with is written. One with may choose an impl for an instance only once.
const chooseImpls = (bindings: readonly ChosenImpl[], around: Around, { inference, loc }: { readonly inference: Inference; readonly loc: Loc }): Requirement => {
  const { environment } = around;
  const required: CapabilityType[] = [];
  for (const binding of bindings) {
    const instance = writtenInstance(binding, environment, inference);
    if (required.some((other) => sameInputs(other, instance))) { fail(binding.loc, `a with chooses an impl for {${typeName(instance)}} twice`); }
    required.push(instance);
  }
  return { required, named: bindings.map((binding) => namedImpl(binding, environment)), allowed: around.effects, environment, loc, instances: [], chosen: around.chosen ?? [] };
};

export { chooseImpls };
