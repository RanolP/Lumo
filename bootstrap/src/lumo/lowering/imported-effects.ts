// The effects of the functions a module imports, placed in the module itself. Their LTIR declarations are another
// Module's, whose locs say nothing about this module's text, so each takes the loc where this module first names the
// Function. A module's LMIR then depends on no other module's positions, which lets a link cache keep it while the lines
// Of the modules it imports move (tooling.typ, 증분 검사).
import type { Binding, ElaboratedModule, Expression } from "#src/lumo/typing/elaborated.ts";
import type { EffectReference } from "#src/syntax.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { children } from "#src/lumo/lowering/integers.ts";
import { fail } from "#src/diagnostic.ts";

// The loc of the first reference to each binding, in the order the module's functions and their bodies are written.
const firstUses = (module: ElaboratedModule): ReadonlyMap<Binding, Loc> => {
  const uses = new Map<Binding, Loc>();
  const visit = (expression: Expression): void => {
    if (expression.kind === "reference" && !uses.has(expression.binding)) { uses.set(expression.binding, expression.loc); }
    for (const child of children(expression)) { visit(child); }
  };
  for (const fn of module.functions) { visit(fn.body); }
  return uses;
};

// Sets every loc in a fresh copy to loc.
const place = (value: unknown, loc: Loc): void => {
  if (typeof value !== "object" || value === null) { return; }
  if ("loc" in value) { Reflect.set(value, "loc", loc); }
  for (const item of Object.values(value)) { place(item, loc); }
};

// Effects with every loc in them, their type arguments' too, replaced by loc.
const relocated = (effects: readonly EffectReference[], loc: Loc): readonly EffectReference[] => {
  const copy = structuredClone(effects);
  place(copy, loc);
  return copy;
};

/**
 * The effects each imported function's LTIR declaration requires, from the effects of every LTIR function by name, with
 * their locs at the function's first use in the module, or at the module's start when only an impl names it.
 * @param {ElaboratedModule} module - The module being lowered.
 * @param {ReadonlyMap<string, readonly EffectReference[]>} declared - The effects of every function it may import.
 * @returns {ReadonlyMap<Binding, readonly EffectReference[]>} The imported functions' effects.
 */
const importedEffects = (module: ElaboratedModule, declared: Readonly<ReadonlyMap<string, readonly EffectReference[]>> = new Map()): Readonly<ReadonlyMap<Binding, readonly EffectReference[]>> => {
  const uses = firstUses(module);
  return new Map(module.imported.map((binding) => {
    const effects = declared.get(binding.name) ?? fail(binding.loc, `internal error: no effects for imported function ${binding.name}`);
    return [binding, relocated(effects, uses.get(binding) ?? module.loc)] as const;
  }));
};

export { importedEffects, relocated };
