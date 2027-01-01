import type { Annotation, JavaScriptTypes } from "#src/target/javascript-types.ts";
import type { Binder, LipirFunction, Type } from "#src/lipir/syntax.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { arrowGenerics, generics, local } from "#src/target/javascript-types.ts";
import { castVariants, conversions, decimalVariants, floatInstances, floatVariants, integerInstances, integerKey, orderings, stringKey, variantValues } from "#src/target/javascript-provided.ts";
import type { EffectReference } from "#src/syntax.ts";
import type { JavaScriptLayout } from "#src/target/javascript-layout.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { orderedKeyedEntries } from "#src/lipir/types.ts";
import { representsAsNumber } from "#src/types/integers.ts";
import { runtimeSource } from "#src/target/javascript-runtime-source.ts";

// The runtime an emitted JavaScript module's main runs on: the integer, text and layout caps the host provides.

// The Program's type aliases, which LIPIR expands in the keys of evidence.
const typeAliases = (program: TypedProgram): Parameters<typeof evidenceName>[0] => new Map(program.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? [[declaration.name, { parameters: declaration.parameters, body: declaration.body }] as const] : []));

// The key of each Array[T] required.
const arrayKeys = (program: TypedProgram, effects: readonly EffectReference[]): readonly string[] => {
  const aliases = typeAliases(program);
  return effects.flatMap((effect) => effect.capability === "Array" ? [evidenceName(aliases, effect)] : []);
};

interface EntryRuntime {
  readonly keys: Readonly<ReadonlySet<string>>;
  // Whether main requires a cap the runtime supplies.
  readonly main: boolean;
  readonly setup: (annotate: Annotation, layout: Readonly<JavaScriptLayout>) => string;
}

// The key of the Array every export shares (javascript-adapters.ts).
const sharedArray = "Array";

interface Effects { readonly all: readonly EffectReference[]; readonly main: readonly EffectReference[]; readonly exporting: boolean }

const entriesFor = (program: TypedProgram, { all: effects, main, exporting }: Readonly<Effects>, pointerWidth: PointerWidth): Omit<EntryRuntime, "main"> => {
  const instances = integerInstances(effects, pointerWidth);
  const compared = effects.flatMap((effect) => [...integerKey(effect, "Compare", pointerWidth).map(([key]) => [key, "integer"] as const), ...stringKey(effect, "Compare").map((key) => [key, "string"] as const)]);
  const texts = effects.flatMap((effect) => stringKey(effect, "Text"));
  const [casts, decimals] = conversions(effects, pointerWidth);
  const [arrays, floats] = [arrayKeys(program, effects), floatInstances(effects, pointerWidth)];
  const shared = exporting && arrays.length > 0 ? [sharedArray] : [];
  // Main looks each of its Arrays up by key; an export takes a shared one, so its keys are not written out.
  const written = [...arrayKeys(program, main), ...shared];
  const keys = new Set(["Trap", "Alloc", "AllocError", ...texts, ...[...compared, ...casts, ...decimals, ...instances].map(([key]) => key), ...arrays, "ByteArray", ...floats.map(({ key }) => key)]);
  return { keys, setup: (annotate: Annotation, layout: Readonly<JavaScriptLayout>): string => {
    const factory = runtimeSource(annotate);
    const wide = String(!representsAsNumber("usize", pointerWidth));
    return `${factory.types}
const arithmetic = (${factory.arithmetic})(${JSON.stringify(instances)});
const runtime = (${factory.integer})(${JSON.stringify({ compared, orderings: orderings(program) })});
const conversions = (${factory.conversion})(${JSON.stringify(casts)}, ${JSON.stringify(decimals)}, ${variantValues(program, [...casts.length > 0 ? [castVariants] : [], ...decimals.length > 0 ? [decimalVariants] : []], { layout, annotate })});${floats.length > 0 ? `
const floats = ${factory.float}(${JSON.stringify(floats)}, ${variantValues(program, [floatVariants], { layout, annotate })});` : ""}
const arrayKeys${annotate(() => ": readonly string[]")} = ${JSON.stringify(written)};
const textKeys${annotate(() => ": readonly string[]")} = ${JSON.stringify(texts)};
const arrays = Object.fromEntries(arrayKeys.map((key) => [key, ${factory.array}(${wide}, $ltir_share)]));
const texts = Object.fromEntries(textKeys.map((key) => [key, ${factory.text}()]));
const supplied${annotate(() => ": Record<string, unknown>")} = { ...arithmetic, ...runtime, ...conversions, ...arrays, ...texts, ByteArray: ${effects.some(({ capability }) => capability === "ByteArray") ? `${factory.bytes}(${wide})` : "undefined"}${floats.length > 0 ? ", ...floats" : ""} };`;
  } };
};

interface Required { readonly main: string; readonly exported: readonly TypedFunctionDeclaration[]; readonly pointerWidth: PointerWidth }

// The runtime for the caps main and the module's other exports require, or undefined when none of them is supplied.
const runtimeSetup = (program: TypedProgram, { main: mainName, exported, pointerWidth }: Readonly<Required>): EntryRuntime | undefined => {
  const main = program.declarations.find((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration" && declaration.name === mainName);
  const aliases = typeAliases(program);
  const all = [...main === undefined ? [] : [main], ...exported].flatMap((declaration) => declaration.effects);
  const effects = [...new Map(all.map((effect) => [evidenceName(aliases, effect), effect])).values()];
  const mainEffects = main?.effects ?? [];
  const runtime = entriesFor(program, { all: effects, main: mainEffects, exporting: exported.length > 0 }, pointerWidth);
  if (!effects.some((effect) => runtime.keys.has(evidenceName(aliases, effect)))) { return undefined; }
  return { ...runtime, main: mainEffects.some((effect) => runtime.keys.has(evidenceName(aliases, effect))) };
};

const hostRuntime = (annotate: Annotation): string => `// The host supplies operations at the LIPIR signatures selected for this entry.\nconst $ltir_host = ${annotate(() => "<Capability,>")}(value${annotate(() => ": unknown")})${annotate(() => ": Capability")} => value${annotate(() => " as Capability")};\n`;

const hostSignature = (item: Readonly<LipirFunction>, runtime: Readonly<EntryRuntime> | undefined, extra: Readonly<ReadonlySet<string>>): LipirFunction => {
  const { evidence, parameters } = item;
  const asked = ({ key }: Readonly<Pick<Binder, "key">>): boolean => key === undefined || runtime?.keys.has(key) !== true && !extra.has(key);
  const type = evidence.type.kind === "keyed" ? { kind: evidence.type.kind, entries: evidence.type.entries.filter((entry) => asked(entry)) } : evidence.type;
  return { ...item, evidence: { ...evidence, type }, parameters: parameters.filter((parameter) => asked(parameter)) };
};

interface Entry { readonly emitted: string; readonly entry: string; readonly item: LipirFunction; readonly runtime: Readonly<EntryRuntime> | undefined; readonly external: Readonly<ReadonlySet<string>> }
interface Rendering { readonly types: Readonly<JavaScriptTypes>; readonly annotate: Annotation }

// A value the runtime made for the key, as a value of type.
const supplied = (key: string, type: Type, { types, annotate }: Readonly<Rendering>): string => `$ltir_host${annotate(() => `<${types.type(type)}>`)}(supplied[${JSON.stringify(key)}])`;

// The evidence an entry hands its function: each cap from the runtime, from an extern, or from what the host passed.
const entryEvidence = ({ item, runtime, external }: Readonly<Entry>, provided: string, rendering: Readonly<Rendering>): string => {
  const entries = item.evidence.type.kind === "keyed" ? orderedKeyedEntries(item.evidence.type.entries) : [];
  const snapshot = entries.length === 0 ? "" : `const received = ${runtime === undefined && external.size === 0 ? provided : `{ ...${provided} }`}; `;
  const slots = entries.map(({ key, type }) => runtime?.keys.has(key) === true ? supplied(key, type, rendering) : `${external.has(key) ? "externs" : "received"}[${JSON.stringify(key)}]`);
  return `() => { ${snapshot}return [${slots.join(", ")}]; }`;
};

const hostEntry = (host: Readonly<Entry>, rendering: Readonly<Rendering>): string => {
  const { emitted, entry, item, runtime, external } = host;
  const { types, annotate } = rendering;
  const signature = hostSignature(item, runtime, external);
  const [thunk, ...parameters] = types.parameters(signature, annotate);
  const provided = `${local(item.evidence.name)}_thunk()`;
  const fallback = external.size > 0 && signature.evidence.type.kind === "keyed" && signature.evidence.type.entries.length === 0 ? " = () => ({})" : "";
  const operands = item.parameters.map(({ name, key = "", type }) => {
    if (external.has(key)) {return `externs[${JSON.stringify(key)}]`;}
    return runtime?.keys.has(key) === true ? supplied(key, type, rendering) : local(name);
  });
  const call = `${emitted}${annotate(() => generics(item.typeParameters))}(${[entryEvidence(host, provided, rendering), ...operands].join(", ")})`;
  return `const ${entry} = ${annotate(() => arrowGenerics(item.typeParameters))}(${[`${thunk}${fallback}`, ...parameters].join(", ")}) => { return ${call}; };`;
};

export type { EntryRuntime };
export { hostEntry, hostRuntime, hostSignature, runtimeSetup, typeAliases };
