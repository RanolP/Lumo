import { readFile, readdir } from "node:fs/promises";
import { parse as parseLumo } from "../../bootstrap/src/lumo/parse.ts";
import { globalName } from "../../bootstrap/src/link.ts";
import path from "node:path";

// Code outside the program that implements a cap main requires, per backend; paths are relative to the package root.
interface Extern { readonly key: string; readonly c: readonly string[]; readonly js: string | undefined }
interface Manifest { readonly name: string; readonly targets: readonly string[]; readonly externs: ReadonlyMap<string, Extern> }
// A module is every .lumo file under one #-folder, outside any #-folder nested deeper (lumo.typ, 모듈).
interface Module { readonly name: string; readonly files: readonly string[]; readonly imports: readonly string[] }
interface Package { readonly root: string; readonly manifest: Manifest; readonly modules: readonly Module[] }

type Value = string | readonly string[];

// The part of TOML a manifest uses: [tables], and keys whose values are strings or arrays of strings.
const parseToml = (text: string, file: string): ReadonlyMap<string, Value> => {
  const values = new Map<string, Value>();
  let table = "";
  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.replace(/(?:^|\s)#.*$/u, "").trim();
    const where = `${file}:${index + 1}`;
    if (line === "") {continue;}
    const header = /^\[([\w.-]+)\]$/u.exec(line);
    if (header !== null) {
      table = `${header[1] ?? ""}.`;
      continue;
    }
    const pair = /^([\w-]+)\s*=\s*(.+)$/u.exec(line);
    if (pair === null) {throw new Error(`${where}: expected [table] or key = value`);}
    const [, key = "", value = ""] = pair;
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "string" && !(Array.isArray(parsed) && parsed.every((item) => typeof item === "string"))) {throw new Error(`${where}: ${key} must be a string or an array of strings`);}
    values.set(`${table}${key}`, parsed);
  }
  return values;
};

// `[caps.Clock]` names a cap of the root module, `[caps.util.Clock]` one of module `<package>.util`; each holds c, a file or
// a list of files, and js, one module. A cap's key in the map is its LTIR name, which the program and the extern code share.
const readExterns = (values: ReadonlyMap<string, Value>, packageName: string, file: string): ReadonlyMap<string, Extern> => {
  const externs = new Map<string, Extern>();
  for (const [name, value] of values) {
    const match = /^caps\.(.+)\.(c|js)$/u.exec(name);
    if (name.startsWith("caps.") && match === null) {throw new Error(`${file}: ${name} is not a cap implementation; use c = "file.c" or js = "file.mjs" under [caps.Name]`);}
    if (match === null) {continue;}
    const [, key = "", backend] = match;
    const segments = key.split(".");
    const capability = segments.at(-1) ?? "";
    const module = [packageName, ...segments.slice(0, -1)].join(".");
    const ltir = module === packageName ? capability : globalName(module, capability);
    const known = externs.get(ltir) ?? { key, c: [], js: undefined };
    if (backend === "js" && typeof value !== "string") {throw new Error(`${file}: caps.${key}.js must be one module`);}
    externs.set(ltir, backend === "c" ? { ...known, c: typeof value === "string" ? [value] : value } : { ...known, js: typeof value === "string" ? value : undefined });
  }
  return externs;
};

// The [caps.*] key of a cap by its LTIR name: a module-qualified name starts with its module's prefix, so the cap is the rest.
const externKey = (ltir: string, packageName: string, modules: readonly string[]): string => {
  for (const module of modules.filter((name) => name !== packageName)) {
    const prefix = globalName(module, "").slice(0, -1);
    if (ltir.startsWith(prefix)) {return [...module.split(".").slice(1), ltir.slice(prefix.length).replace(/^\d+/u, "")].join(".");}
  }
  return ltir;
};

const readManifest = async (root: string): Promise<Manifest> => {
  const file = path.join(root, "vesta.toml");
  const values = parseToml(await readFile(file, "utf8"), file);
  const name = values.get("package.name");
  const targets = values.get("package.targets") ?? ["c"];
  if (typeof name !== "string" || !/^[a-z][\w-]*$/u.test(name)) {throw new Error(`${file}: [package] name must be a lowercase identifier`);}
  if (typeof targets === "string") {throw new Error(`${file}: [package] targets must be an array`);}
  return { name, targets, externs: readExterns(values, name, file) };
};

const discoverModules = async (root: string, packageName: string): Promise<readonly Module[]> => {
  const source = path.join(root, "src");
  const entries = await readdir(source, { recursive: true, withFileTypes: true });
  const modules = new Map<string, string[]>();
  for (const entry of entries.filter((item) => item.isFile() && item.name.endsWith(".lumo"))) {
    const file = path.join(entry.parentPath, entry.name);
    const segments = path.relative(source, entry.parentPath).split(path.sep).filter((segment) => segment.startsWith("#")).map((segment) => segment.slice(1));
    const name = [packageName, ...segments].join(".");
    modules.set(name, [...modules.get(name) ?? [], file]);
  }
  if (modules.size === 0) {throw new Error(`${source} holds no .lumo files`);}
  const found = await Promise.all([...modules].map(async ([name, files]): Promise<Module> => {
    const sorted = files.toSorted();
    return { name, files: sorted, imports: await importsOf(sorted) };
  }));
  return found.toSorted((left, right) => (left.name < right.name ? -1 : Number(left.name > right.name)));
};

// The modules a module imports. A file that does not parse imports nothing here; building it reports the error.
const importsOf = async (files: readonly string[]): Promise<readonly string[]> => {
  const texts = await Promise.all(files.map(async (file) => readFile(file, "utf8")));
  try {
    return parseLumo(texts.join("\n")).declarations.flatMap((declaration) => declaration.kind === "importDeclaration" ? [declaration.path.join(".")] : []);
  } catch {
    return [];
  }
};

// A module and every module it reaches through imports; names no module declares are left for the compiler to report.
const closureOf = (modules: readonly Module[], root: string): readonly Module[] => {
  const reached = new Map<string, Module>();
  const visit = (name: string): void => {
    const module = modules.find((candidate) => candidate.name === name);
    if (module === undefined || reached.has(name)) {return;}
    reached.set(name, module);
    for (const imported of module.imports) {visit(imported);}
  };
  visit(root);
  return [...reached.values()];
};

const readPackage = async (root: string): Promise<Package> => {
  const manifest = await readManifest(root);
  return { root, manifest, modules: await discoverModules(root, manifest.name) };
};

export { type Extern, type Manifest, type Module, type Package, closureOf, externKey, parseToml, readPackage };
