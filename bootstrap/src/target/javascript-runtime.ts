import type { Annotation, JavaScriptTypes } from "#src/target/javascript-types.ts";
import type { LipirFunction, Type } from "#src/lipir/syntax.ts";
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

// Each Layout[T] required, and whether T is u8, whose Regions are bytes. A type parameter's Region is an array, which
// Holds any T.
const layoutKeys = (program: TypedProgram, effects: readonly EffectReference[]): readonly (readonly [string, boolean])[] => {
  const aliases = typeAliases(program);
  return effects.flatMap((effect) => effect.capability === "Layout" ? [[evidenceName(aliases, effect), effect.args?.[0]?.kind === "name" && effect.args[0].name === "u8"] as const] : []);
};

interface EntryRuntime {
  readonly keys: Readonly<ReadonlySet<string>>;
  readonly named: readonly (string | undefined)[];
  // Whether main requires a cap the runtime supplies.
  readonly main: boolean;
  readonly setup: (annotate: Annotation, layout: Readonly<JavaScriptLayout>) => string;
}

// The keys of the Layouts every export shares (javascript-adapters.ts).
const sharedLayouts = [["Layout", false], ["Layout[u8]", true]] as const;

interface Effects { readonly all: readonly EffectReference[]; readonly main: readonly EffectReference[]; readonly exporting: boolean }

const entriesFor = (program: TypedProgram, { all: effects, main, exporting }: Readonly<Effects>, pointerWidth: PointerWidth): Omit<EntryRuntime, "named" | "main"> => {
  const instances = integerInstances(effects, pointerWidth);
  const compared = effects.flatMap((effect) => [...integerKey(effect, "Compare", pointerWidth).map(([key]) => [key, "integer"] as const), ...stringKey(effect, "Compare").map((key) => [key, "string"] as const)]);
  const texts = effects.flatMap((effect) => stringKey(effect, "Text"));
  const [casts, decimals] = conversions(effects, pointerWidth);
  const [layouts, floats] = [layoutKeys(program, effects), floatInstances(effects, pointerWidth)];
  const shared = exporting && layouts.length > 0 ? sharedLayouts : [];
  // Main looks each of its Layouts up by key; an export takes a shared one, so its keys are not written out.
  const written = [...layoutKeys(program, main), ...shared];
  const keys = new Set(["Trap", "Alloc", "AllocError", ...texts, ...[...compared, ...casts, ...decimals, ...instances, ...layouts].map(([key]) => key), ...floats.map(({ key }) => key)]);
  return { keys, setup: (annotate: Annotation, layout: Readonly<JavaScriptLayout>): string => {
    const factory = runtimeSource(annotate);
    return `${factory.types}
const arithmetic = (${factory.arithmetic})(${JSON.stringify(instances)});
const runtime = (${factory.integer})(${JSON.stringify({ compared, orderings: orderings(program) })});
const conversions = (${factory.conversion})(${JSON.stringify(casts)}, ${JSON.stringify(decimals)}, ${variantValues(program, [...casts.length > 0 ? [castVariants] : [], ...decimals.length > 0 ? [decimalVariants] : []], { layout, annotate })});${floats.length > 0 ? `
const floats = ${factory.float}(${JSON.stringify(floats)}, ${variantValues(program, [floatVariants], { layout, annotate })});` : ""}
const layoutKeys${annotate(() => ": readonly (readonly [string, boolean])[]")} = ${JSON.stringify(written)};
const textKeys${annotate(() => ": readonly string[]")} = ${JSON.stringify(texts)};
const layouts = Object.fromEntries(layoutKeys.map(([key, bytes]) => [key, ${factory.layout}(bytes)]));
const texts = Object.fromEntries(textKeys.map((key) => [key, ${factory.text}(${String(!representsAsNumber("usize", pointerWidth))})]));
const supplied = { ...arithmetic, ...runtime, ...conversions, ...layouts, ...texts${floats.length > 0 ? ", ...floats" : ""} };`;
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
  const named = mainEffects.flatMap((effect) => effect.name === undefined ? [] : [evidenceName(new Map(), effect)]).map((key) => runtime.keys.has(key) ? key : undefined);
  return { ...runtime, named, main: mainEffects.some((effect) => runtime.keys.has(evidenceName(aliases, effect))) };
};

const hostRuntime = (annotate: Annotation): string => `// The host supplies operations at the LIPIR signatures selected for this entry.\nconst $ltir_host = ${annotate(() => "<Capability,>")}(value${annotate(() => ": unknown")})${annotate(() => ": Capability")} => value${annotate(() => " as Capability")};\n`;

const hostSignature = (item: Readonly<LipirFunction>, runtime: Readonly<EntryRuntime> | undefined, extra: Readonly<ReadonlySet<string>>): LipirFunction => {
  const { evidence, parameters } = item;
  const type = evidence.type.kind === "keyed" ? { kind: evidence.type.kind, entries: evidence.type.entries.filter(({ key }) => runtime?.keys.has(key) !== true && !extra.has(key)) } : evidence.type;
  return { ...item, evidence: { ...evidence, type }, parameters: parameters.filter((_item, index) => runtime?.named[index] === undefined) };
};

interface Entry { readonly emitted: string; readonly entry: string; readonly item: LipirFunction; readonly runtime: Readonly<EntryRuntime> | undefined; readonly external: Readonly<ReadonlySet<string>>; readonly started: boolean }
interface Rendering { readonly types: Readonly<JavaScriptTypes>; readonly annotate: Annotation }

// The caps main was started with, which its functions read where they use them. A host that calls main again while it runs
// May start it with others, so each run gives back what the one around it was started with.
const starting = ({ evidence, call }: { readonly evidence: string; readonly call: string }): string => `const before = $ltir_started; $ltir_started = { ...${evidence} }; try { return ${call}; } finally { $ltir_started = before; }`;
const startedCaps = (annotate: Annotation): string => `let $ltir_started${annotate(() => ": Readonly<Record<string, unknown>>")} = {};\n`;

// A value the runtime made for the key, as a value of type.
const supplied = (key: string, type: Readonly<Type>, { types, annotate }: Readonly<Rendering>): string => `$ltir_host${annotate(() => `<${types.type(type)}>`)}(supplied[${JSON.stringify(key)}])`;

// The evidence an entry hands its function: each cap from the runtime, from an extern, or from what the host passed.
const entryEvidence = ({ item, runtime, external }: Readonly<Entry>, provided: string, rendering: Readonly<Rendering>): string => {
  const entries = item.evidence.type.kind === "keyed" ? orderedKeyedEntries(item.evidence.type.entries) : [];
  const snapshot = entries.length === 0 ? "" : `const received = ${runtime === undefined && external.size === 0 ? provided : `{ ...${provided} }`}; `;
  const slots = entries.map(({ key, type }) => runtime?.keys.has(key) === true ? supplied(key, type, rendering) : `${external.has(key) ? "externs" : "received"}[${JSON.stringify(key)}]`);
  return `() => { ${snapshot}return [${slots.join(", ")}]; }`;
};

const hostEntry = (host: Readonly<Entry>, rendering: Readonly<Rendering>): string => {
  const { emitted, entry, item, runtime, external, started } = host;
  const { types, annotate } = rendering;
  const signature = hostSignature(item, runtime, external);
  const [thunk, ...parameters] = types.parameters(signature, annotate);
  const provided = `${local(item.evidence.name)}_thunk()`;
  const fallback = external.size > 0 && signature.evidence.type.kind === "keyed" && signature.evidence.type.entries.length === 0 ? " = () => ({})" : "";
  const operands = item.parameters.map(({ name, type }, index) => {
    const key = runtime?.named[index];
    return key === undefined ? local(name) : supplied(key, type, rendering);
  });
  const call = `${emitted}${annotate(() => generics(item.typeParameters))}(${[entryEvidence(host, provided, rendering), ...operands].join(", ")})`;
  return `${started ? startedCaps(annotate) : ""}const ${entry} = ${annotate(() => arrowGenerics(item.typeParameters))}(${[`${thunk}${fallback}`, ...parameters].join(", ")}) => { ${started ? starting({ evidence: provided, call }) : `return ${call};`} };`;
};

export type { EntryRuntime };
export { hostEntry, hostRuntime, hostSignature, runtimeSetup, typeAliases };
