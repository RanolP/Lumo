import type { Annotation, JavaScriptTypes } from "#src/target/javascript-types.ts";
import type { EffectReference, Type } from "#src/syntax.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { arrowGenerics, generics, local } from "#src/target/javascript-types.ts";
import { checkTargetLiteral, representsAsNumber, targetIntegerRange } from "#src/types/integers.ts";
import { unitValue, variantPath } from "#src/types/variant-tags.ts";
import type { JavaScriptLayout } from "#src/target/javascript-layout.ts";
import type { LipirFunction } from "#src/lipir/syntax.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { orderedKeyedEntries } from "#src/lipir/types.ts";
import { runtimeSource } from "#src/target/javascript-runtime-source.ts";

// The runtime an emitted JavaScript module's main runs on: the integer, text and layout caps the host provides.

// The items of the union an operation of a cap returns, such as Compare.compare's Ordering.
const resultItems = (program: TypedProgram, capability: string, tag: string): readonly Type[] => {
  const declared = program.declarations.find((declaration) => declaration.kind === "capabilityDeclaration" && declaration.name === capability);
  const operation = declared?.kind === "capabilityDeclaration" ? declared.entries.find((entry) => entry.tag === tag)?.type : undefined;
  const result = operation?.kind === "function" && operation.result.kind === "return" ? operation.result.value : undefined;
  const union = program.declarations.find((declaration) => declaration.kind === "typeDeclaration" && result?.kind === "name" && declaration.name === result.name);
  return union?.kind === "typeDeclaration" && union.body.kind === "union" ? union.body.items : [];
};
// The tags of the Ordering that Compare returns, in discriminant order: less, equal and greater.
const orderingTags = (program: TypedProgram): readonly string[] => {
  const tags = resultItems(program, "Compare", "compare").flatMap((item) => item.kind === "tag" ? [item.value] : []);
  return tags.toSorted((left, right) => Number(left.split("=").at(-1)) - Number(right.split("=").at(-1)));
};
// The tags a type's values may carry, through its unions, tuples and recursion.
const tagsIn = (type: Type): readonly string[] => {
  if (type.kind === "tag") { return [type.value]; }
  if (type.kind === "union" || type.kind === "tuple") { return type.items.flatMap((item) => tagsIn(item)); }
  return type.kind === "mu" ? tagsIn(type.body) : [];
};
// The core variants IntCast and Decimal give, by their paths.
const castUnits = ["Option.none"];
const castBuilt = ["Option.some"];
const decimalUnits = ["ParseIntError.empty", "ParseIntError.invalid_digit", "ParseIntError.pos_overflow", "ParseIntError.neg_overflow"];
const decimalBuilt = ["Result.ok", "Result.err"];

// Those variants as the module builds them, each by a function: of its field, or of nothing for one without fields.
const conversionValues = (program: TypedProgram, { casts, decimals }: { readonly casts: boolean; readonly decimals: boolean }, { layout, annotate }: { readonly layout: Readonly<JavaScriptLayout>; readonly annotate: Annotation }): string => {
  const tags = program.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? tagsIn(declaration.body) : []);
  const find = (name: string): string | undefined => tags.find((tag) => variantPath(tag).endsWith(`#${name}`));
  const units = [...casts ? castUnits : [], ...decimals ? decimalUnits : []].map((name) => {
    const tag = find(name);
    return `${JSON.stringify(name)}: () => ${tag === undefined ? JSON.stringify(name) : layout.value(tag)}`;
  });
  const built = [...casts ? castBuilt : [], ...decimals ? decimalBuilt : []].map((name) => {
    const tag = find(name);
    const code = tag === undefined ? `({ ${name.split(".")[1]}: { 0: $ltir_field } })` : layout.record(tag, ["", "$ltir_field"]);
    return `${JSON.stringify(name)}: ($ltir_field${annotate(() => ": unknown")}) => ${code}`;
  });
  return `{ ${[...units, ...built].join(", ")} }`;
};
const integerKey = (effect: EffectReference, capability: string, pointerWidth: PointerWidth): readonly (readonly [string, string, string])[] => {
  const type = effect.args?.[0];
  const range = type?.kind === "name" ? targetIntegerRange(type.name, pointerWidth) : undefined;
  return effect.capability === capability && range !== undefined ? [[evidenceName(new Map(), effect), String(range[0]), String(range[1])]] : [];
};

const stringKey = (effect: EffectReference, capability: string): readonly string[] => {
  const type = effect.args?.[0];
  return effect.capability === capability && type?.kind === "name" && type.name === "String" ? [evidenceName(new Map(), effect)] : [];
};

// The IntCast keys main requires, each with its target type's range, and the Decimal keys with their type's range.
const conversions = (effects: readonly EffectReference[], pointerWidth: PointerWidth): readonly [readonly (readonly [string, string, string])[], readonly (readonly [string, string, string])[]] => [
  effects.flatMap((effect) => {
    const target = effect.args?.[1];
    const range = target?.kind === "name" ? targetIntegerRange(target.name, pointerWidth) : undefined;
    return effect.capability === "IntCast" && range !== undefined ? [[evidenceName(new Map(), effect), String(range[0]), String(range[1])] as const] : [];
  }),
  effects.flatMap((effect) => integerKey(effect, "Decimal", pointerWidth)),
];

// The Program's type aliases, which LIPIR expands in the keys of evidence.
const typeAliases = (program: TypedProgram): Parameters<typeof evidenceName>[0] => new Map(program.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? [[declaration.name, { parameters: declaration.parameters, body: declaration.body }] as const] : []));

// Each Layout[T] required, and whether T is u8, whose Regions are bytes. A type parameter's Region is an array, which
// Holds any T.
const layoutKeys = (program: TypedProgram, effects: readonly EffectReference[]): readonly (readonly [string, boolean])[] => {
  const aliases = typeAliases(program);
  return effects.flatMap((effect) => effect.capability === "Layout" ? [[evidenceName(aliases, effect), effect.args?.[0]?.kind === "name" && effect.args[0].name === "u8"] as const] : []);
};

const integerLiteral = (text: string, type: string, pointerWidth: PointerWidth): string => {
  const value = BigInt(text);
  checkTargetLiteral(value, type, pointerWidth);
  return `${value}${representsAsNumber(type, pointerWidth) ? "" : "n"}`;
};

const integerInstances = (effects: readonly EffectReference[], pointerWidth: PointerWidth): readonly (readonly [string, string, string, string])[] => effects.flatMap((effect) => ([["IntAdd", "+"], ["IntSub", "-"], ["IntMul", "*"], ["IntDiv", "/"], ["IntRem", "%"]] as const).flatMap(([capability, operator]) => integerKey(effect, capability, pointerWidth).map(([key, minimum, maximum]) => [key, minimum, maximum, operator] as const)));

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
  const layouts = layoutKeys(program, effects);
  const shared = exporting && layouts.length > 0 ? sharedLayouts : [];
  // Main looks each of its Layouts up by key; an export takes a shared one, so its keys are not written out.
  const written = [...layoutKeys(program, main), ...shared];
  const keys = new Set(["Trap", "Owner", "Alloc", "AllocError", ...texts, ...[...compared, ...casts, ...decimals, ...instances, ...layouts].map(([key]) => key)]);
  return { keys, setup: (annotate: Annotation, layout: Readonly<JavaScriptLayout>): string => {
    const factory = runtimeSource(annotate);
    return `${factory.types}
const arithmetic = (${factory.arithmetic})(${JSON.stringify(instances)});
const runtime = (${factory.integer})(${JSON.stringify({ compared, orderings: orderingTags(program).map((tag) => unitValue(tag)) })});
const conversions = (${factory.conversion})(${JSON.stringify(casts)}, ${JSON.stringify(decimals)}, ${conversionValues(program, { casts: casts.length > 0, decimals: decimals.length > 0 }, { layout, annotate })});
const layoutKeys${annotate(() => ": readonly (readonly [string, boolean])[]")} = ${JSON.stringify(written)};
const textKeys${annotate(() => ": readonly string[]")} = ${JSON.stringify(texts)};
const layouts = Object.fromEntries(layoutKeys.map(([key, bytes]) => [key, ${factory.layout}(bytes)]));
const texts = Object.fromEntries(textKeys.map((key) => [key, ${factory.text}(${String(!representsAsNumber("usize", pointerWidth))})]));
const supplied = { ...arithmetic, ...runtime, ...conversions, ...layouts, ...texts };`;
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

interface Entry { readonly emitted: string; readonly entry: string; readonly item: LipirFunction; readonly runtime: Readonly<EntryRuntime> | undefined; readonly external: Readonly<ReadonlySet<string>> }
interface Rendering { readonly types: Readonly<JavaScriptTypes>; readonly annotate: Annotation }

const hostEntry = ({ emitted, entry, item, runtime, external }: Readonly<Entry>, { types, annotate }: Readonly<Rendering>): string => {
  const signature = hostSignature(item, runtime, external);
  const [thunk, ...parameters] = types.parameters(signature, annotate);
  const evidence = `${local(item.evidence.name)}_thunk`;
  const fallback = external.size > 0 && signature.evidence.type.kind === "keyed" && signature.evidence.type.entries.length === 0 ? " = () => ({})" : "";
  const entries = item.evidence.type.kind === "keyed" ? orderedKeyedEntries(item.evidence.type.entries) : [];
  const provided = `${evidence}()`;
  const snapshot = entries.length === 0 ? "" : `const received = ${runtime === undefined && external.size === 0 ? provided : `{ ...${provided} }`}; `;
  const slots = entries.map(({ key, type }) => {
    const name = JSON.stringify(key);
    if (runtime?.keys.has(key) === true) { return `$ltir_host${annotate(() => `<${types.type(type)}>`)}(supplied[${name}])`; }
    return `${external.has(key) ? "externs" : "received"}[${name}]`;
  });
  const operands = [
    `() => { ${snapshot}return [${slots.join(", ")}]; }`,
    ...item.parameters.map(({ name, type }, index) => {
      const key = runtime?.named[index];
      return key === undefined ? local(name) : `$ltir_host${annotate(() => `<${types.type(type)}>`)}(supplied[${JSON.stringify(key)}])`;
    }),
  ];
  return `const ${entry} = ${annotate(() => arrowGenerics(item.typeParameters))}(${[`${thunk}${fallback}`, ...parameters].join(", ")}) => { return ${emitted}${annotate(() => generics(item.typeParameters))}(${operands.join(", ")}); };`;
};

export type { EntryRuntime };
export { hostEntry, hostRuntime, hostSignature, integerLiteral, runtimeSetup, typeAliases };
