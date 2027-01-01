import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import type { Declaration } from "#src/syntax.ts";
import { jsActuals } from "#src/target/javascript-actuals.ts";
import { rootLocal } from "#src/link.ts";
import { targetTypeOf } from "#src/types/target-types.ts";

// The names a d.mts gives a host (lipir.typ JS 내보내기): what the program wrote, where LTIR renamed it.

// Words TypeScript does not take as the name of a binding.
const reserved: ReadonlySet<string> = new Set("await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield eval arguments".split(" "));

// The types a declaration may not be named after: TypeScript's own, and the ones the generated file writes.
const taken: ReadonlySet<string> = new Set("any unknown never void undefined null number string boolean bigint symbol object Record Array ReadonlyArray Uint8Array DataView ArrayBuffer Map WeakMap Set Error Object Function Symbol Promise Number String BigInt Boolean Math JSON".split(" "));

const identifier = /^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u;
const usable = (name: string): boolean => identifier.test(name) && !reserved.has(name) && !name.startsWith("$ltir_");

// The first of the name, name_, name__ and so on that is not used yet.
const unused = (name: string, used: Readonly<ReadonlySet<string>>): string => used.has(name) ? unused(`${name}_`, used) : name;

// Each name made distinct from the ones before it and from `used`.
const distinct = (names: readonly string[], used: Readonly<ReadonlySet<string>>): readonly string[] => {
  const seen = new Set(used);
  return names.map((name) => {
    const chosen = unused(name, seen);
    seen.add(chosen);
    return chosen;
  });
};

// The written segments of an LTIR global name, each after its length.
const segments = (name: string): readonly string[] => {
  const length = /^\d+/u.exec(name)?.[0];
  if (length === undefined) { return name === "" ? [] : [name]; }
  const end = length.length + Number(length);
  return [name.slice(length.length, end), ...segments(name.slice(end))];
};

type Named = Pick<Exclude<Declaration, TypedFunctionDeclaration | { readonly kind: "functionDeclaration" }>, "name" | "source">;

// The types the target gives core's caps, which no declaration of the program names: each is written as its member.
const actuals: ReadonlyMap<string, { readonly source: string | undefined; readonly parameters: readonly string[] }> = new Map(jsActuals.map(({ name, parameters }) => [name, { source: targetTypeOf(name)?.member, parameters }]));

// The name each type and cap is exported under: the root module's as declared, and another's as declared unless another
// Declaration has it too, when it takes its module's name.
const typeNames = (declarations: readonly Named[], root: string | undefined): ReadonlyMap<string, string> => {
  const own = (name: string): boolean => root !== undefined && rootLocal(root, name) !== name;
  const count = Map.groupBy(declarations, ({ source }) => source);
  const used = new Set(taken);
  const ordered = [...declarations.filter(({ name }) => own(name)), ...declarations.filter(({ name }) => !own(name))];
  return new Map(ordered.flatMap(({ name, source }) => {
    if (source === undefined || !usable(source)) { return []; }
    const clashes = used.has(source) || !own(name) && (count.get(source)?.length ?? 0) > 1;
    const chosen = unused(clashes ? segments(name.replace(/^_L/u, "")).join("_") : source, used);
    used.add(chosen);
    return [[name, chosen] as const];
  }));
};

interface PublicNames {
  // The exported name of a type or cap declaration, by its LTIR name.
  readonly declaration: (name: string) => string | undefined;
  // The name of a type as a host writes it, without methods.
  readonly data: (name: string) => string | undefined;
  // The written names of a declaration's or function's type variables, in order.
  readonly variables: (name: string) => readonly string[];
  // The written names of a function's value parameters.
  readonly parameters: (name: string) => readonly string[];
  // The written names of a cap operation's parameters.
  readonly operands: (cap: string, operation: string) => readonly string[];
  // The unique symbol that keeps a type with priv fields from being written outside.
  readonly opaque: string;
}

// The names of parameters, written where the program wrote one.
const binders = (written: readonly (string | undefined)[]): readonly string[] => distinct(written.map((name, index) => {
  if (name === undefined) { return `arg${index}`; }
  return usable(name) ? name : `${name}_`;
}), new Set());

// The name each type is exported under as a host writes it: its own with Data, where no other declaration has that.
const dataNames = (types: Readonly<ReadonlyMap<string, string>>): ReadonlyMap<string, string> => {
  const used = new Set([...taken, ...types.values()]);
  return new Map([...types].map(([name, written]: readonly [string, string]) => {
    const chosen = unused(`${written}Data`, used);
    used.add(chosen);
    return [name, chosen] as const;
  }));
};

const publicNames = (program: TypedProgram, root: string | undefined): PublicNames => {
  const named = program.declarations.filter((declaration) => declaration.kind !== "functionDeclaration");
  const types = typeNames([...named, ...[...actuals].map(([name, { source }]: readonly [string, { readonly source: string | undefined }]) => ({ name, source }))], root);
  const data = dataNames(types);
  const exportedTypes = new Set([...types.values(), ...data.values()]);
  const byName = new Map(program.declarations.map((declaration) => [declaration.name, declaration]));
  const variables = (name: string): readonly string[] => {
    const declaration = byName.get(name);
    if (declaration === undefined) { return distinct(actuals.get(name)?.parameters ?? [], exportedTypes); }
    const parameters = declaration.kind === "functionDeclaration" ? declaration.typeParameters : declaration.parameters;
    // A variable must not hide an exported type that the same signature names.
    return distinct(parameters.map((parameter) => parameter.source ?? parameter.name), exportedTypes);
  };
  const parameters = (name: string): readonly string[] => {
    const declaration = byName.get(name);
    return declaration?.kind === "functionDeclaration" ? binders(declaration.parameters.map(({ source }) => source)) : [];
  };
  const operands = (cap: string, operation: string): readonly string[] => {
    const declaration = byName.get(cap);
    const type = declaration?.kind === "capabilityDeclaration" ? declaration.entries.find(({ tag }) => tag === operation)?.type : undefined;
    return type?.kind === "function" ? binders(type.parameters.map(({ source, name }) => source ?? name)) : [];
  };
  const values = root !== undefined && program.declarations.some(({ name }) => rootLocal(root, name) === "opaque");
  return { declaration: (name) => types.get(name), data: (name) => data.get(name), variables, parameters, operands, opaque: values ? "$ltir_opaque" : "opaque" };
};

export type { PublicNames };
export { publicNames, reserved };
