import type { Annotation, HostCap, Scope } from "#src/target/javascript-types.ts";
import type { Declared, Of } from "#src/lipir/types.ts";
import type { EffectReference, Type as SyntaxType } from "#src/syntax.ts";
import type { LipirFunction, Program, Type } from "#src/lipir/syntax.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { argumentsOf, arrowGenerics, freeTypeVariables, generics, local, scopeOf } from "#src/target/javascript-types.ts";
import { runtimeSetup, typeAliases } from "#src/target/javascript-runtime.ts";
import type { EntryRuntime } from "#src/target/javascript-runtime.ts";
import type { JavaScriptAdapters } from "#src/target/javascript-adapters.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { made } from "#src/syntax.ts";
import { orderedKeyedEntries } from "#src/lipir/types.ts";
import { rootLocal } from "#src/link.ts";

// What a Lumo module's JavaScript exports (lipir.typ JS 내보내기): each function the root module declares, under the name it
// Declares, and each fn of a type impl under its type, as `Point.sum`. A function takes its parameters. The caps its
// Host has to give it go under `.with`, by the name the program writes, and the caps the runtime gives it are supplied. A
// Type impl's fn that takes its receiver, and does not change it, is also a method of the values of its type.

interface Exported { readonly declaration: TypedFunctionDeclaration; readonly path: readonly string[] }

// A cap the host gives: the name it goes under, and where the function takes it.
interface Handler { readonly name: string; readonly cap: Readonly<Of<"cap">>; readonly key?: string; readonly parameter?: number }

// Each cap parameter's evidence key; the cap parameters come before the values.
interface ApiExport { readonly path: readonly string[]; readonly item: Readonly<LipirFunction>; readonly parameters: readonly string[]; readonly handlers: readonly Handler[]; readonly receiver: boolean }

const hidden = /^_I\d+(?:_|$)/u;

// The declarations of the root module a host may call: not main, which has its own entry, nor an impl's fns.
const exportedDeclarations = (program: TypedProgram, root: string, entry: string): readonly Exported[] => program.declarations.flatMap((declaration) => {
  if (declaration.kind !== "functionDeclaration" || declaration.name === entry) { return []; }
  const own = rootLocal(root, declaration.name);
  if (own === declaration.name || hidden.test(own)) { return []; }
  return [{ declaration, path: (declaration.source ?? own).split(/\.|::/u) }];
});

// The name each declaration was written under.
const written = (program: TypedProgram): ReadonlyMap<string, string> => new Map(program.declarations.map((declaration) => [declaration.name, declaration.source ?? declaration.name]));

// A cap or a type argument as the program writes it, such as `Raise[Missing]`.
const spell = (type: SyntaxType, names: Readonly<ReadonlyMap<string, string>>): string => {
  if (type.kind === "name") {
    const args = type.args.length === 0 ? "" : `[${type.args.map((item) => spell(item, names)).join(", ")}]`;
    return `${names.get(type.name) ?? type.name}${args}`;
  }
  if (type.kind === "tuple" || type.kind === "union") { return `(${type.items.map((item) => spell(item, names)).join(type.kind === "tuple" ? ", " : " | ")})`; }
  return type.kind === "tag" ? type.value : type.kind;
};

const spelled = (effect: EffectReference, names: Readonly<ReadonlyMap<string, string>>): string => effect.name ?? spell(made({ kind: "name", name: effect.capability, args: effect.args ?? [] }), names);

interface Naming { readonly names: Readonly<ReadonlyMap<string, string>>; readonly aliases: Readonly<Parameters<typeof evidenceName>[0]>; readonly supplied: Readonly<ReadonlySet<string>> }

// The caps a host gives a function: its evidence that the runtime does not supply, and its cap parameters.
const handlers = (declaration: TypedFunctionDeclaration, item: Readonly<LipirFunction>, { names, aliases, supplied }: Readonly<Naming>): readonly Handler[] => {
  const unnamed = new Map(declaration.effects.flatMap((effect) => effect.name === undefined ? [[evidenceName(aliases, effect), spelled(effect, names)] as const] : []));
  const entries = item.evidence.type.kind === "keyed" ? orderedKeyedEntries(item.evidence.type.entries) : [];
  const fromEvidence = entries.flatMap(({ key, type }) => supplied.has(key) || type.kind !== "cap" ? [] : [{ name: unnamed.get(key) ?? key, cap: type, key }]);
  const named = declaration.effects.filter((effect) => effect.name !== undefined);
  const fromParameters = named.flatMap((effect, parameter) => {
    const type = item.parameters.at(parameter)?.type;
    return type?.kind !== "cap" || supplied.has(evidenceName(aliases, effect)) ? [] : [{ name: spelled(effect, names), cap: type, parameter }];
  });
  return [...fromParameters, ...fromEvidence];
};

// Two caps written the same, from different modules, go under their LTIR keys.
const distinct = (all: readonly Handler[]): readonly Handler[] => all.map((handler) => all.filter(({ name }) => name === handler.name).length > 1 ? { ...handler, name: handler.key ?? handler.name } : handler);

interface Source { readonly lipir: Readonly<Program>; readonly supplied: Readonly<ReadonlySet<string>>; readonly aliases: Naming["aliases"] }

const apiExports = (program: TypedProgram, exported: readonly Exported[], { lipir, supplied, aliases }: Readonly<Source>): readonly ApiExport[] => {
  const names = written(program);
  const functions = new Map(lipir.functions.map((item) => [item.name, item]));
  return exported.map(({ declaration, path }) => {
    const item = functions.get(declaration.name);
    if (item === undefined) { throw new Error(`internal error: no LIPIR export ${declaration.name}`); }
    const parameters = declaration.effects.flatMap((effect) => effect.name === undefined ? [] : [evidenceName(aliases, effect)]);
    // Lowering marks a method's source name with `::`.
    return { path, item, parameters, handlers: distinct(handlers(declaration, item, { names, aliases, supplied })), receiver: declaration.source?.includes("::") === true };
  });
};

interface Rendering {
  readonly annotate: Annotation;
  readonly adapters: Readonly<JavaScriptAdapters>;
  readonly declarations: Declared;
  readonly code: (name: string) => string;
  // Whether a call of the function may return a bounce or an abort.
  readonly bounces: (item: Readonly<LipirFunction>) => boolean;
  readonly aborts: (item: Readonly<LipirFunction>) => boolean;
}

// The value parameters, after the cap parameters.
const values = ({ item, parameters }: Readonly<ApiExport>): readonly { readonly name: string; readonly type: Type }[] => item.parameters.slice(parameters.length);

// Type parameters a cap names are bound by `.with`, the rest by `.run`.
const bound = ({ item, handlers: all }: Readonly<ApiExport>): readonly [readonly string[], readonly string[]] => {
  const named = new Set(all.flatMap(({ cap }) => freeTypeVariables(cap)));
  return [item.typeParameters.filter((name) => named.has(name)), item.typeParameters.filter((name) => !named.has(name))];
};

// What the function takes: its cap parameters, a handler or a supplied cap each, then the JavaScript values.
const operands = ({ item, parameters, handlers: all }: Readonly<ApiExport>, adapters: Readonly<JavaScriptAdapters>): readonly string[] => item.parameters.map((part, index) => {
  const key = parameters.at(index);
  if (key === undefined) { return adapters.lumo(local(part.name), part.type); }
  const given = all.findIndex((handler) => handler.parameter === index);
  return given === -1 ? adapters.slot(key, part.type) : `$ltir_handler_${given}`;
});

// The expression that calls the function with the caps and the JavaScript values.
const body = (api: Readonly<ApiExport>, rendering: Readonly<Rendering>): string => {
  const { item, handlers: all } = api;
  const { adapters, annotate } = rendering;
  const entries = item.evidence.type.kind === "keyed" ? orderedKeyedEntries(item.evidence.type.entries) : [];
  const slots = entries.map(({ key, type }) => {
    const index = all.findIndex((handler) => handler.key === key);
    return index === -1 ? adapters.slot(key, type) : `$ltir_handler_${index}`;
  });
  const types = annotate(() => generics(item.typeParameters));
  const call = `${rendering.code(item.name)}${types}(${[`() => [${slots.join(", ")}]`, ...operands(api, adapters)].join(", ")})`;
  const run = rendering.bounces(item) ? `$ltir_run(${call})` : call;
  return adapters.js(adapters.escaping(run, rendering.aborts(item)), item.result);
};

const taking = (api: Readonly<ApiExport>, parameters: readonly string[], rendering: Readonly<Rendering>): string => {
  const { adapters, annotate } = rendering;
  const binders = values(api).map(({ name, type }) => `${local(name)}${annotate(() => `: ${adapters.type(type)}`)}`);
  return `${annotate(() => arrowGenerics(parameters))}(${binders.join(", ")}) => ${body(api, rendering)}`;
};

const handlerTypes = (all: readonly Handler[], adapters: Readonly<JavaScriptAdapters>, scope?: Scope): string => `{ ${all.map(({ name, cap }) => `${JSON.stringify(name)}: ${adapters.handlerType(cap, scope)}`).join("; ")} }`;

// The JavaScript of one export: a function, or an object whose `.with` takes its handlers.
const wrapper = (api: Readonly<ApiExport>, name: string, rendering: Readonly<Rendering>): string => {
  const { adapters, annotate } = rendering;
  if (api.handlers.length === 0) { return `const ${name} = ${taking(api, api.item.typeParameters, rendering)};\n`; }
  const [first, rest] = bound(api);
  const caps = api.handlers.map((handler, index) => `const $ltir_handler_${index}${annotate(() => `: ${adapters.type(handler.cap)}`)} = ${adapters.handler(`$ltir_handlers[${JSON.stringify(handler.name)}]`, handler.cap)}; `).join("");
  const argument = `$ltir_handlers${annotate(() => `: ${handlerTypes(api.handlers, adapters)}`)}`;
  return `const ${name} = { with: ${annotate(() => arrowGenerics(first))}(${argument}) => { ${caps}return { run: ${taking(api, rest, rendering)} }; } };\n`;
};

// The TypeScript parameters a host gives a function, past the ones skipped.
const hostParameters = (api: Readonly<ApiExport>, adapters: Readonly<JavaScriptAdapters>, { scope, skip }: { readonly scope: Scope; readonly skip: number }): string => {
  const taken = adapters.names?.parameters(api.item.name) ?? [];
  return adapters.given(true, () => values(api).slice(skip).map(({ type }, index) => `${taken[index + skip] ?? `arg${index + skip}`}: ${adapters.type(type, scope)}`).join(", "));
};

// The TypeScript type of the same. As a method it takes no receiver, whose type parameters its type's alias binds.
const signature = (api: Readonly<ApiExport>, adapters: Readonly<JavaScriptAdapters>, method?: { readonly bound: Scope }): string => {
  const scope: Scope = new Map([...scopeOf(api.item.typeParameters, adapters.names?.variables(api.item.name) ?? []), ...method?.bound ?? []]);
  const binders = (variables: readonly string[]): string => argumentsOf(variables.filter((name) => method?.bound.has(name) !== true).map((name) => scope.get(name) ?? name));
  const parameters = hostParameters(api, adapters, { scope, skip: method === undefined ? 0 : 1 });
  const result = adapters.given(false, () => adapters.type(api.item.result, scope));
  if (api.handlers.length === 0) { return `${binders(api.item.typeParameters)}(${parameters})${method === undefined ? " => " : ": "}${result}`; }
  const [first, rest] = bound(api);
  const handed = adapters.given(true, () => handlerTypes(api.handlers, adapters, scope));
  return `{ with: ${binders(first)}(handlers: ${handed}) => { run: ${binders(rest)}(${parameters}) => ${result} } }`;
};

interface Member { readonly type: string; readonly member: string; readonly name: string }
type Names = readonly (readonly [string, string])[];
interface TypeObject { readonly type: string; readonly name: string; readonly code: string }

// The export names: a function's own, and a type's object of its fns, merged into a function of the same name.
const groups = (all: readonly ApiExport[], names: readonly string[]): { readonly code: string; readonly exports: Names } => {
  const plain = new Map(all.flatMap((api: Readonly<ApiExport>, index) => api.path.length === 1 ? [[api.path[0], names[index]] as const] : []));
  const members: readonly Member[] = all.flatMap((api: Readonly<ApiExport>, index) => api.path.length === 1 ? [] : [{ type: api.path[0], member: api.path.slice(1).join("."), name: names[index] }]);
  const types = [...new Set(members.map(({ type }: Member) => type))];
  const objects = types.map((type, index) => {
    const object = `{ ${members.filter((each: Member) => each.type === type).map(({ member, name }: Member) => `${JSON.stringify(member)}: ${name}`).join(", ")} }`;
    const own = plain.get(type);
    return { type, name: `$ltir_type_${index}`, code: `const $ltir_type_${index} = ${own === undefined ? object : `Object.assign(${own}, ${object})`};\n` };
  });
  const functions = [...plain].filter(([name]: readonly [string, string]) => !types.includes(name));
  return { code: objects.map(({ code }: TypeObject) => code).join(""), exports: [...functions, ...objects.map(({ type, name }: TypeObject) => [type, name] as const)] };
};

// The name an export's function has in the module.
const apiName = (index: number): string => `$ltir_api_${index}`;

const apiModule = (all: readonly ApiExport[], rendering: Readonly<Rendering>): { readonly code: string; readonly exports: Names } => {
  const names = all.map((_api, index) => apiName(index));
  const wrappers = all.map((api, index) => wrapper(api, names[index], rendering)).join("");
  const grouped = groups(all, names);
  return { code: `${wrappers}${grouped.code}`, exports: grouped.exports };
};

interface Requested { readonly root: string | undefined; readonly entry: string; readonly pointerWidth: PointerWidth; readonly hostCaps: readonly HostCap[] }
interface Offer { readonly runtime: EntryRuntime | undefined; readonly api: readonly ApiExport[] | undefined }

// What a program's module gives its host. A Lumo module's exports are what its root declares; a host that binds caps of
// Its own starts main alone.
const offeredBy = (program: TypedProgram, lipir: Readonly<Program>, { root, entry, pointerWidth, hostCaps }: Readonly<Requested>): Offer => {
  const exported = root === undefined || hostCaps.length > 0 ? undefined : exportedDeclarations(program, root, entry);
  const runtime = runtimeSetup(program, { main: entry, exported: (exported ?? []).map(({ declaration }) => declaration), pointerWidth });
  const api = exported === undefined ? undefined : apiExports(program, exported, { lipir, supplied: runtime?.keys ?? new Set(), aliases: typeAliases(program) });
  return { runtime, api };
};

export type { ApiExport, Offer, Requested };
export { apiModule, apiName, exportedDeclarations, offeredBy, signature, values };
