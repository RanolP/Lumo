import type { EffectReference, Loc, Program } from "#src/syntax.ts";
import { abortingCapabilities, capabilityDeclaration } from "#src/lumo/lowering/capabilities.ts";
import { enumName, lowerEnum } from "#src/lumo/lowering/signatures.ts";
import { functionEffects, importedEffects } from "#src/lumo/lowering/integers.ts";
import { BodyLowering } from "#src/lumo/lowering/declarations.ts";
import { CaptureAnalysis } from "#src/lumo/lowering/captures.ts";
import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import { fail } from "#src/diagnostic.ts";
import { threadModule } from "#src/lumo/lowering/threading.ts";

// The fn of an impl for an operation that is not fn! returns, so it reaches no cap with an fn! operation, such as the
// AllocError every allocation requires, unless a with in it meets that cap.
const requireReturningClause = (fn: { readonly loc: Loc; readonly aborts: boolean; readonly effects: readonly EffectReference[] }, operation: { readonly name: string; readonly aborts: boolean } | undefined, aborting: Readonly<ReadonlySet<string>>): void => {
  if (operation === undefined || operation.aborts || !fn.aborts) { return; }
  const caps = fn.effects.filter((effect) => aborting.has(effect.capability)).map((effect) => effect.capability);
  const hint = caps.includes("AllocError") ? "; a with in it meets AllocError without aborting: with AllocError = core.trap_on_oom();" : "";
  fail(fn.loc, `fn ${operation.name} may abort through {${caps.join(", ")}}, but operation ${operation.name} is not fn!${hint}`);
};

// Lowers a module whose mut and let parameters are already threaded through values.
const lowerThreaded = (module: ElaboratedModule, moduleName: string, options: { readonly imported?: Readonly<ReadonlyMap<string, readonly EffectReference[]>> }): Program => {
  const imported = importedEffects(module, options.imported);
  const effects = functionEffects(module, imported);
  const analysis = new CaptureAnalysis(module.functions);
  const aborting = abortingCapabilities(module);
  const typeNames = module.enums.flatMap((item) => [enumName(item), ...item.typeParameters.map((parameter) => parameter.name)]);
  const clauses = new Map(module.impls.flatMap((impl) => impl.methods.map((method) => [method.binding, impl.instance.definition.operations.find((operation) => operation.name === method.operation)] as const)));
  const lowered = (fn: ElaboratedModule["functions"][number]): Program["declarations"][number] => {
    const declaration = new BodyLowering(module, moduleName, { analysis, effects, imported, aborting }).function(fn, { captures: new Map(), typeNames: [] });
    requireReturningClause(declaration, clauses.get(fn.binding), aborting);
    return { ...declaration, kind: "functionDeclaration", name: fn.binding.name };
  };
  const declarations: Program["declarations"] = [ ...module.capabilities.map((definition) => capabilityDeclaration(definition)), ...module.enums.map((definition) => ({ kind: "typeDeclaration", loc: definition.loc, name: enumName(definition), parameters: definition.typeParameters, body: lowerEnum(definition, moduleName, { reserved: typeNames }) } satisfies Program["declarations"][number])), ...module.functions.map(lowered)];
  return { declarations };
};
// Lowers an elaborated module to LMIR; options.imported has the LTIR effects of every function it may import, by LTIR name.
const lowerModule = (module: ElaboratedModule, moduleName: string, options: { readonly imported?: Readonly<ReadonlyMap<string, readonly EffectReference[]>> } = {}): Program => lowerThreaded(threadModule(module), moduleName, options);

export { lowerModule };
