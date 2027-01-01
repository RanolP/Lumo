import type { Annotation, HostCap, JavaScriptTypes } from "#src/target/javascript-types.ts";
import type { LipirFunction, Program, Type } from "#src/lipir/syntax.ts";
import { arrowGenerics, generics, signatureOf } from "#src/target/javascript-types.ts";
import { hostEntry, hostRuntime } from "#src/target/javascript-runtime.ts";
import { methodOwners, registrations } from "#src/target/javascript-methods.ts";
import type { ApiExport } from "#src/target/javascript-api.ts";
import type { EntryRuntime } from "#src/target/javascript-runtime.ts";
import { JavaScriptAdapters } from "#src/target/javascript-adapters.ts";
import type { TailPlan } from "#src/target/javascript-tails.ts";
import { apiModule } from "#src/target/javascript-api.ts";
import { declared } from "#src/lipir/types.ts";
import { hostBundle } from "#src/target/javascript-host.ts";
import { returnsAbort } from "#src/target/javascript-control.ts";

// What an emitted module gives its host: the entry, main, and the other functions it exports. A Lumo module exports what
// Its root declares (javascript-api.ts); any other program exports every function as it takes it.

interface Surface {
  readonly lipir: Readonly<Program>;
  readonly runtime: Readonly<EntryRuntime> | undefined;
  readonly api: readonly ApiExport[] | undefined;
  readonly hostCaps: readonly HostCap[];
  readonly entry: string;
  readonly types: Readonly<JavaScriptTypes>;
  readonly annotate: Annotation;
  readonly plan: Readonly<TailPlan>;
  readonly held: (code: string, type: Type) => string;
  // Whether the module reads the caps the host starts main with.
  readonly code: (name: string) => string;
}

interface Given { readonly name: string; readonly item: LipirFunction; readonly emitted: string; readonly wrapper: string }

const hostEntryName = "$ltir_entry";

const functionOf = ({ lipir }: Readonly<Surface>, name: string): LipirFunction => {
  const item = lipir.functions.find((candidate) => candidate.name === name);
  if (item === undefined) { throw new Error(`internal error: no LIPIR function ${name}`); }
  return item;
};

const aborting = (item: Readonly<LipirFunction>): boolean => item.aborts || returnsAbort(item.body);

// A function that runs a bounce before it hands its result to the host, and throws an abort there: no catch takes it.
const wrapper = (item: Readonly<LipirFunction>, index: number, surface: Readonly<Surface>): string => {
  const { annotate, types, plan, code } = surface;
  const parameters = types.parameters(item, annotate).join(", ");
  const generic = annotate(() => arrowGenerics(item.typeParameters));
  const called = `${code(item.name)}${annotate(() => generics(item.typeParameters))}(${signatureOf(item).parameters.join(", ")})`;
  const run = plan.mayBounce.has(item.name) ? `$ltir_run(${called})` : called;
  return `const $ltir_export_${index} = ${generic}(${parameters}) => ${aborting(item) ? `$ltir_escape(${run})` : run};\n`;
};

const given = ([name, target]: readonly [string, string], index: number, surface: Readonly<Surface>): Given => {
  const item = functionOf(surface, target);
  const plain = !surface.plan.mayBounce.has(target) && !aborting(item);
  return { name, item, emitted: plain ? surface.code(target) : `$ltir_export_${index}`, wrapper: plain ? "" : wrapper(item, index, surface) };
};

// The host caps main takes, the runtime the module supplies, and the entry that hands main both.
const setup = (main: Readonly<Given> | undefined, surface: Readonly<Surface>): string => {
  const { runtime, hostCaps, types, annotate } = surface;
  const rendering = { types, annotate };
  const host = runtime === undefined && hostCaps.length === 0 ? "" : hostRuntime(annotate);
  const supplied = runtime === undefined ? "" : `${runtime.setup(annotate, types.layout)}\n`;
  if (main === undefined) { return `${host}${supplied}`; }
  const bundle = hostCaps.length === 0 ? "" : hostBundle({ item: main.item, caps: hostCaps }, rendering);
  const external = new Set(hostCaps.map(({ key }) => key));
  return `${host}${supplied}${bundle}\n${hostEntry({ emitted: main.emitted, entry: hostEntryName, item: main.item, runtime: runtime?.main === true ? runtime : undefined, external }, rendering)}`;
};

interface Module { readonly code: readonly string[]; readonly escapes: boolean }

const moduleSurface = (surface: Readonly<Surface>): Module => {
  const { lipir, api, hostCaps, entry, plan, annotate, types, runtime } = surface;
  const kept = [...lipir.exports].filter(([name]: readonly [string, string]) => name === entry || api === undefined && hostCaps.length === 0);
  const exported = kept.map((each: readonly [string, string], index) => given(each, index, surface));
  const main = exported.find(({ name }) => name === entry);
  const adapters = new JavaScriptAdapters({ annotate, types, declarations: declared(lipir), supplied: runtime?.keys ?? new Set(), bouncing: plan.bouncing, methods: methodOwners(api ?? [], types.layout), held: surface.held });
  const rest = apiModule(api ?? [], { annotate, adapters, declarations: declared(lipir), code: surface.code, bounces: (item) => plan.mayBounce.has(item.name), aborts: aborting });
  // The host starts the program at the export named main.
  const names = [...exported.map(({ name, emitted }) => name === entry ? `${hostEntryName} as "main"` : `${emitted} as ${JSON.stringify(name)}`), ...rest.exports.map(([name, emitted]: readonly [string, string]) => `${emitted} as ${JSON.stringify(name)}`)];
  const escapes = adapters.escapes || exported.some(({ name, item, wrapper: text }) => name !== "" && text !== "" && aborting(item));
  // The supplied caps the exports name come after the runtime that supplies them.
  return { code: [...exported.map(({ wrapper: text }) => text), setup(main, surface), `${adapters.declarations()}${rest.code}${registrations(api ?? [], { annotate, layout: types.layout })}`, `export { ${names.join(", ")} };\n`], escapes };
};

export { moduleSurface };
export type { Offer } from "#src/target/javascript-api.ts";
