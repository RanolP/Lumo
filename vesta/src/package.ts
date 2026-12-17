import { readFile, readdir } from "node:fs/promises";
import { parse as parseLumo } from "../../bootstrap/src/lumo/parse.ts";
import { coreName, globalName } from "../../bootstrap/src/link.ts";
import path from "node:path";

// Code outside the program that implements a cap, per backend: `key` is how [caps.*] names it, `module` the module that
// declares it. Paths are relative to the package root.
interface Extern { readonly key: string; readonly module: string; readonly capability: string; readonly c: readonly string[]; readonly js: string | undefined }
// Where a dependency comes from, as in Cargo: a path, a git repository at a rev, tag or branch, or both. With both, the path
// is used when the depending package is a local checkout, and git when it was itself fetched from git.
interface GitRef { readonly kind: "rev" | "tag" | "branch"; readonly value: string }
// `name` is the key the dependent imports it by; `package` is the package's own name when it differs, as in Cargo.
interface Dependency { readonly name: string; readonly package: string | undefined; readonly path: string | undefined; readonly git: string | undefined; readonly ref: GitRef | undefined }
interface Manifest { readonly name: string; readonly targets: readonly string[]; readonly externs: readonly Extern[]; readonly dependencies: readonly Dependency[] }
// A module is every .lumo file under one #-folder, outside any #-folder nested deeper (lumo.typ, 모듈).
interface Module { readonly name: string; readonly files: readonly string[]; readonly imports: readonly string[] }
interface Package { readonly root: string; readonly manifest: Manifest; readonly modules: readonly Module[] }

type Value = string | readonly string[];

// `{ path = "../util", git = "https://…" }`: the pairs of an inline table whose values are strings.
const parseInline = (body: string, where: string): readonly (readonly [string, string])[] => {
  const pairs: (readonly [string, string])[] = [];
  const text = body.trim();
  const pair = /\s*([\w-]+)\s*=\s*("(?:[^"\\]|\\.)*")\s*(?:,|$)/uy;
  while (pair.lastIndex < text.length) {
    const match = pair.exec(text);
    if (match === null) {throw new Error(`${where}: an inline table holds key = "string" pairs separated by commas`);}
    const [, key = "", value = "\"\""] = match;
    pairs.push([key, String(JSON.parse(value))]);
  }
  return pairs;
};

// The part of TOML a manifest uses: [tables], and keys whose values are strings, arrays of strings, or inline tables of
// strings, which become dotted keys.
const parseToml = (text: string, file: string): ReadonlyMap<string, Value> => {
  const values = new Map<string, Value>();
  let table = "";
  const counts = new Map<string, number>();
  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.replace(/(?:^|\s)#.*$/u, "").trim();
    const where = `${file}:${index + 1}`;
    if (line === "") {continue;}
    // `[[package]]` starts the next element of an array of tables: its keys are package.0.name, package.1.name, …
    const element = /^\[\[([\w.-]+)\]\]$/u.exec(line);
    if (element !== null) {
      const name = element[1] ?? "";
      const position = counts.get(name) ?? 0;
      counts.set(name, position + 1);
      table = `${name}.${position}.`;
      continue;
    }
    const header = /^\[([\w.-]+)\]$/u.exec(line);
    if (header !== null) {
      table = `${header[1] ?? ""}.`;
      continue;
    }
    // A quoted key holds dots as part of the key, as `"x.unicode.properties" = { path = "…" }` names one dependency.
    const pair = /^(?:([\w-]+)|"([\w.-]+)")\s*=\s*(.+)$/u.exec(line);
    if (pair === null) {throw new Error(`${where}: expected [table] or key = value`);}
    const [, bare, quoted, value = ""] = pair;
    const key = bare ?? quoted ?? "";
    const inline = /^\{(.*)\}$/u.exec(value);
    if (inline !== null) {
      for (const [field, item] of parseInline(inline[1] ?? "", where)) {values.set(`${table}${key}.${field}`, item);}
      continue;
    }
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "string" && !(Array.isArray(parsed) && parsed.every((item) => typeof item === "string"))) {throw new Error(`${where}: ${key} must be a string or an array of strings`);}
    values.set(`${table}${key}`, parsed);
  }
  return values;
};

// `[caps.Clock]` names a cap of the package's root module, `[caps.util.Clock]` one of its module `<package>.util`; each holds
// c, a file or a list of files, and js, one module.
const readExterns = (values: ReadonlyMap<string, Value>, packageName: string, file: string): readonly Extern[] => {
  const externs = new Map<string, Extern>();
  for (const [name, value] of values) {
    const match = /^caps\.(.+)\.(c|js)$/u.exec(name);
    if (name.startsWith("caps.") && match === null) {throw new Error(`${file}: ${name} is not a cap implementation; use c = "file.c" or js = "file.mjs" under [caps.Name]`);}
    if (match === null) {continue;}
    const [, key = "", backend] = match;
    const segments = key.split(".");
    const known = externs.get(key) ?? { key, module: [packageName, ...segments.slice(0, -1)].join("."), capability: segments.at(-1) ?? "", c: [], js: undefined };
    if (backend === "js" && typeof value !== "string") {throw new Error(`${file}: caps.${key}.js must be one module`);}
    externs.set(key, backend === "c" ? { ...known, c: typeof value === "string" ? [value] : value } : { ...known, js: typeof value === "string" ? value : undefined });
  }
  return [...externs.values()];
};

const dependencyFields: ReadonlySet<string> = new Set(["path", "git", "github", "rev", "tag", "branch", "package"]);
const refKinds = ["rev", "tag", "branch"] as const;

const dependencyOf = (name: string, fields: ReadonlyMap<string, string>, file: string): Dependency => {
  const where = `${file}: dependency ${name}`;
  if (fields.has("git") && fields.has("github")) {throw new Error(`${where} gives both git and github; github = "owner/repo" is short for git = "https://github.com/owner/repo"`);}
  const github = fields.get("github");
  const git = fields.get("git") ?? (github === undefined ? undefined : `https://github.com/${github}`);
  const refs = refKinds.filter((kind) => fields.has(kind));
  if (refs.length > 1) {throw new Error(`${where} gives more than one of rev, tag and branch`);}
  if (refs.length > 0 && git === undefined) {throw new Error(`${where}: rev, tag and branch need git`);}
  if (git === undefined && !fields.has("path")) {throw new Error(`${where} needs path or git`);}
  const [kind] = refs;
  return { name, package: fields.get("package"), path: fields.get("path"), git, ref: kind === undefined ? undefined : { kind, value: fields.get(kind) ?? "" } };
};

// [dependencies] holds `name = { path = "../name" }`, `name = { git = "https://…", tag = "v1" }`, or both. A plain string is a
// registry version in Cargo; registries are not supported yet.
const readDependencies = (values: ReadonlyMap<string, Value>, file: string): readonly Dependency[] => {
  const fields = new Map<string, Map<string, string>>();
  for (const [key, value] of values) {
    if (!key.startsWith("dependencies.")) {continue;}
    const match = /^dependencies\.([a-z][\w-]*(?:\.[a-z][\w-]*)*)\.([\w-]+)$/u.exec(key);
    if (match === null) {throw new Error(`${file}: ${key}: write a dependency as name = { path = "../name" } or { git = "https://…" }; registry versions are not supported yet`);}
    const [, name = "", field = ""] = match;
    if (!dependencyFields.has(field) || typeof value !== "string") {throw new Error(`${file}: dependency ${name}: ${field} is not one of path, git, github, rev, tag, branch or package with a string value`);}
    if (name === "src") {throw new Error(`${file}: a dependency cannot be named src`);}
    fields.set(name, new Map([...fields.get(name) ?? [], [field, value]]));
  }
  return [...fields].map(([name, given]) => dependencyOf(name, given, file)).toSorted((left, right) => (left.name < right.name ? -1 : Number(left.name > right.name)));
};

// Where the [caps.*] entry for a cap goes, from its LTIR name: the module's length-prefixed segments followed by the
// length-prefixed cap name. A package's root module's cap goes by its own name.
const externKey = (ltir: string, packages: readonly { readonly name: string; readonly manifest: string; readonly modules: readonly string[] }[]): { readonly key: string; readonly manifest: string } => {
  for (const found of packages) {
    for (const module of found.modules) {
      const prefix = globalName(module, "").slice(0, -1);
      const rest = ltir.startsWith(prefix) ? /^(\d+)(.+)$/u.exec(ltir.slice(prefix.length)) : null;
      if (rest !== null && Number(rest[1]) === rest[2]?.length) {return { key: [...module.split(".").slice(1), rest[2]].join("."), manifest: found.manifest };}
    }
  }
  return { key: ltir, manifest: packages[0]?.manifest ?? "vesta.toml" };
};

const readManifest = async (root: string): Promise<Manifest> => {
  const file = path.join(root, "vesta.toml");
  const values = parseToml(await readFile(file, "utf8"), file);
  const name = values.get("package.name");
  const targets = values.get("package.targets") ?? ["c"];
  // A name may hold dots (lumo.typ, 모듈): x.unicode.properties.
  if (typeof name !== "string" || !/^[a-z][\w-]*(?:\.[a-z][\w-]*)*$/u.test(name)) {throw new Error(`${file}: [package] name must be lowercase identifiers joined by dots`);}
  if (name === coreName) {throw new Error(`${file}: [package] name ${coreName} is the core library's`);}
  if (typeof targets === "string") {throw new Error(`${file}: [package] targets must be an array`);}
  return { name, targets, externs: readExterns(values, name, file), dependencies: readDependencies(values, file) };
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

// The modules a module imports. A file that does not parse imports nothing here; building it reports the error. The
// Files are joined as a build joins them (lumo.typ, 모듈), so the build finds this parse already done.
const importsOf = async (files: readonly string[]): Promise<readonly string[]> => {
  const texts = await Promise.all(files.map(async (file) => readFile(file, "utf8")));
  try {
    return parseLumo(texts.map((text) => (text.endsWith("\n") ? text : `${text}\n`)).join("")).declarations.flatMap((declaration) => declaration.kind === "importDeclaration" ? [declaration.path.join(".")] : []);
  } catch {
    return [];
  }
};

// A module and every module it reaches through imports; names no module declares are left for the compiler to report.
const closureOf = <Found extends Module>(modules: readonly Found[], root: string): readonly Found[] => {
  const reached = new Map<string, Found>();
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

export { type Dependency, type Extern, type GitRef, type Manifest, type Module, type Package, closureOf, externKey, parseToml, readPackage };
