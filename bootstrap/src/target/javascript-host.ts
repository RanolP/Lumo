import type { Annotation, HostCap, JavaScriptTypes } from "#src/target/javascript-types.ts";
import { arrowGenerics, generics, local } from "#src/target/javascript-types.ts";
import type { LipirFunction } from "#src/lipir/syntax.ts";

interface Bundle {
  readonly emitted: string;
  readonly main: string;
  readonly item: LipirFunction;
  readonly signature: LipirFunction;
  readonly caps: readonly HostCap[];
}

interface Rendering { readonly types: Readonly<JavaScriptTypes>; readonly annotate: Annotation }

const hostOperations = (annotate: Annotation): string => `const $ltir_operations = (module${annotate(() => ": Readonly<Record<string, unknown>>")}) => Object.fromEntries(Object.entries(module).flatMap(([name, operation]) => typeof operation === "function" ? [[name, (_capabilities${annotate(() => ": unknown")}, ...args${annotate(() => ": unknown[]")}) => operation(...args) ?? []]] : []));`;

const imports = (caps: readonly HostCap[], annotate: Annotation): string => {
  const modules = caps.map(({ url }) => `import(String(${JSON.stringify(url)}))`).join(", ");
  const bindings = caps.map((_cap, index) => `$ltir_extern_${index}`).join(", ");
  const types = annotate(() => `: [${caps.map(() => "Readonly<Record<string, unknown>>").join(", ")}]`);
  return `const [${bindings}]${types} = await Promise.all([${modules}]);`;
};

const hostValues = ({ item, caps }: Readonly<Bundle>, { types, annotate }: Readonly<Rendering>): string => {
  const entries = item.evidence.type.kind === "keyed" ? item.evidence.type.entries : [];
  return caps.map(({ key }, index) => {
    const entry = entries.find((part) => part.key === key);
    if (entry === undefined) { throw new Error(`internal error: main requires no host cap ${key}`); }
    return `${JSON.stringify(key)}: $ltir_host${annotate(() => `<${types.type(entry.type)}>`)}($ltir_operations($ltir_extern_${index}))`;
  }).join(", ");
};

const hostBundle = (bundle: Readonly<Bundle>, rendering: Readonly<Rendering>): string => {
  const { types, annotate } = rendering;
  const { emitted, main, item, signature, caps } = bundle;
  const [thunk, ...parameters] = types.parameters(signature, annotate);
  const evidence = `${local(item.evidence.name)}_thunk`;
  const fallback = signature.evidence.type.kind === "keyed" && signature.evidence.type.entries.length === 0 ? " = () => ({})" : "";
  const operands = [`() => ({ ...${evidence}(), ...externs })`, ...signature.parameters.map(({ name }) => local(name))];
  const generic = annotate(() => arrowGenerics(signature.typeParameters));
  return `${imports(caps, annotate)}\n${hostOperations(annotate)}\nconst externs = { ${hostValues(bundle, rendering)} };\nconst ${emitted} = ${generic}(${[`${thunk}${fallback}`, ...parameters].join(", ")}) => ${main}${annotate(() => generics(item.typeParameters))}(${operands.join(", ")});`;
};

export { hostBundle };
