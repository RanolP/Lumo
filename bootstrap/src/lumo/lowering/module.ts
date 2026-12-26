import type { EffectReference, Loc, Program } from "#src/syntax.ts";
import { enumName, lowerEnum } from "#src/lumo/lowering/signatures.ts";
import { BodyLowering } from "#src/lumo/lowering/declarations.ts";
import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import type { FunctionType } from "#src/lumo/typing/types.ts";
import { analyseModule } from "#src/lumo/lowering/analysis.ts";
import { capabilityDeclaration } from "#src/lumo/lowering/capabilities.ts";
import { contractChecks } from "#src/lumo/lowering/contract-checks.ts";
import { fail } from "#src/diagnostic.ts";
import { threadModule } from "#src/lumo/lowering/threading.ts";

// The fn of an impl for an operation that is not fn! returns, so it reaches no cap with an fn! operation, such as the
// AllocError every allocation requires, unless a with in it meets that cap, or the operation declares that cap, as
// TryFrom.try_from declares Raise: the performer meets it, and the abort goes to that performer's with.
const requireReturningClause = (fn: { readonly loc: Loc; readonly aborts: boolean; readonly effects: readonly EffectReference[] }, operation: { readonly name: string; readonly aborts: boolean; readonly signature: FunctionType } | undefined, aborting: Readonly<ReadonlySet<string>>): void => {
  if (operation === undefined || operation.aborts || !fn.aborts) { return; }
  const declared = new Set(operation.signature.effects.slice(1).flatMap((effect) => effect.kind === "capability" ? [effect.definition.global ?? effect.definition.name] : []));
  const caps = fn.effects.filter((effect) => aborting.has(effect.capability) && !declared.has(effect.capability)).map((effect) => effect.capability);
  if (caps.length === 0) { return; }
  const hint = caps.includes("AllocError") ? "; a with in it meets AllocError without aborting: with AllocError = core.trap_on_oom();" : "";
  fail(fn.loc, `fn ${operation.name} may abort through {${caps.join(", ")}}, but operation ${operation.name} is not fn!${hint}`);
};

// Lowers a module whose mut and let parameters are already threaded through values. The functions' summaries are known
// Before any is lowered; each body's captures are worked out once, for its lowering.
const lowerThreaded = (module: ElaboratedModule, moduleName: string, options: { readonly imported?: Readonly<ReadonlyMap<string, readonly EffectReference[]>>}): Program => {
  const analysis = analyseModule(module, options.imported);
  const typeNames = module.enums.flatMap((item) => [enumName(item), ...item.typeParameters.map((parameter) => parameter.name)]);
  const clauses = new Map(module.impls.flatMap((impl) => impl.methods.map((method) => [method.binding, impl.instance.definition.operations.find((operation) => operation.name === method.operation)] as const)));
  const lowered = (fn: ElaboratedModule["functions"][number]): Program["declarations"][number] => {
    const declaration = new BodyLowering(module, moduleName, analysis.function(fn)).function(fn, { captures: new Map(), typeNames: [] });
    requireReturningClause(declaration, clauses.get(fn.binding), analysis.aborting);
    return { ...declaration, kind: "functionDeclaration", name: fn.binding.name, ...fn.inline === undefined ? {} : { inline: fn.inline } };
  };
  const declarations: Program["declarations"] = [ ...module.capabilities.map((definition) => capabilityDeclaration(definition)), ...module.enums.map((definition) => ({ kind: "typeDeclaration", loc: definition.loc, name: enumName(definition), parameters: definition.typeParameters, body: lowerEnum(definition, moduleName, { reserved: typeNames }) } satisfies Program["declarations"][number])), ...module.functions.map(lowered)];
  return { declarations };
};
// Lowers an elaborated module to LMIR; options.imported has the LTIR effects of every function it may import, by LTIR name.
const lowerModule = (module: ElaboratedModule, moduleName: string, options: { readonly imported?: Readonly<ReadonlyMap<string, readonly EffectReference[]>>} = {}): Program => lowerThreaded(threadModule({ ...module, functions: [...module.functions, ...contractChecks(module)] }), moduleName, options);

export { lowerModule };
