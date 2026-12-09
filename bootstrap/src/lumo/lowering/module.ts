import type { EffectReference, Program } from "#src/syntax.ts";
import { enumName, lowerEnum } from "#src/lumo/lowering/signatures.ts";
import { functionEffects, importedEffects } from "#src/lumo/lowering/integers.ts";
import { BodyLowering } from "#src/lumo/lowering/declarations.ts";
import { CaptureAnalysis } from "#src/lumo/lowering/captures.ts";
import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import { capabilityDeclaration } from "#src/lumo/lowering/capabilities.ts";
import { threadModule } from "#src/lumo/lowering/threading.ts";

// Lowers a module whose mut and let parameters are already threaded through values.
const lowerThreaded = (module: ElaboratedModule, moduleName: string, options: { readonly imported?: Readonly<ReadonlyMap<string, readonly EffectReference[]>> }): Program => {
  const imported = importedEffects(module, options.imported);
  const effects = functionEffects(module, imported);
  const analysis = new CaptureAnalysis(module.functions);
  const typeNames = module.enums.flatMap((item) => [enumName(item), ...item.typeParameters.map((parameter) => parameter.name)]);
  const declarations: Program["declarations"] = [ ...module.capabilities.map((definition) => capabilityDeclaration(definition)), ...module.enums.map((definition) => ({ kind: "typeDeclaration", loc: definition.loc, name: enumName(definition), parameters: definition.typeParameters, body: lowerEnum(definition, moduleName, { reserved: typeNames }) } satisfies Program["declarations"][number])), ...module.functions.map((fn) => ({ ...new BodyLowering(module, moduleName, { analysis, effects, imported }).function(fn, { captures: new Map(), typeNames: [] }), kind: "functionDeclaration", name: fn.binding.name } satisfies Program["declarations"][number]))];
  return { declarations };
};
// Lowers an elaborated module to LMIR; options.imported has the LTIR effects of every function it may import, by LTIR name.
const lowerModule = (module: ElaboratedModule, moduleName: string, options: { readonly imported?: Readonly<ReadonlyMap<string, readonly EffectReference[]>> } = {}): Program => lowerThreaded(threadModule(module), moduleName, options);

export { lowerModule };
