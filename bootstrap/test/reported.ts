import type { Program, Type } from "#src/syntax.ts";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { parse, parseLmir } from "#src/parse.ts";
import type { Dialect } from "./linking.ts";
import { entryName } from "#src/link.ts";
import { execFile } from "node:child_process";
import { linkLmir } from "./linking.ts";
import { lumo } from "./lumo.ts";
import path from "node:path";
import { promisify } from "node:util";
import { readCoreModules } from "#src/core-files.ts";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const output = path.resolve(root, "out");

// Std.test's TestReporter as LTIR and LMIR name it (lumo.typ, std.test).
const reporter = "_L3std4test12TestReporter";
const reporterDeclaration = `cap ${reporter} { \`start\`: fn (String) -> return (), \`failure\`: fn (String) -> return (), \`compared\`: fn (String, String) -> return (), \`note\`: fn (String, String) -> return (), \`skip\`: fn (String) -> return (), \`finish\`: fn () -> return () }`;
// What the wrapper renames the program's main to.
const subject = "reported_main";

const dialectOf = (file: string): Dialect => {
  const extension = path.extname(file).slice(1);
  if (extension === "ltir" || extension === "lmir" || extension === "lumo") { return extension; }
  throw new Error(`${file} is not a Lumo, LTIR or LMIR file`);
};

// The main toLtir names the root module of a Lumo file it gets as a string; LTIR and LMIR name their own main.
const mainName = (dialect: Dialect): string => entryName(dialect === "lumo" ? "main" : undefined);

// What main returns: a String or an integer, named by its LTIR type, or a tuple of them, which may nest.
type Shape = string | readonly Shape[];
const shapeOf = (type: Type): Shape => {
  if (type.kind === "tuple") { return type.items.map((item) => shapeOf(item)); }
  return type.kind === "name" ? type.name : "?";
};
const flat = (shape: Shape): readonly string[] => typeof shape === "string" ? [shape] : shape.flatMap((item) => flat(item));
// The pattern that binds each item of shape to item0, item1, … in order, starting at first.
const pattern = (shape: Shape, first: number): string => {
  if (typeof shape === "string") { return `item${first}`; }
  const starts = shape.map((_item, index) => first + shape.slice(0, index).reduce((count, item) => count + flat(item).length, 0));
  return `(${shape.map((item, index) => pattern(item, starts[index] ?? first)).join(", ")})`;
};

// Main's type is settled once the program is linked, so this stops before optimization, which a run of the wrapper does.
const declarationsOf = (source: string, dialect: Dialect, core: Awaited<ReturnType<typeof readCoreModules>>): Program["declarations"] => {
  if (dialect === "ltir") { return parse(source).declarations; }
  if (dialect === "lmir") { return parseLmir(source).declarations; }
  return linkLmir([{ name: "main", source, package: "main" }, ...core], "main").declarations;
};

const shapeOfMain = (source: string, dialect: Dialect, core: Awaited<ReturnType<typeof readCoreModules>>): Shape => {
  const main = declarationsOf(source, dialect, core).find((declaration) => declaration.kind === "functionDeclaration" && declaration.name === mainName(dialect));
  if (main?.kind !== "functionDeclaration") { throw new Error("the program does not declare fn main"); }
  const { result } = main;
  return shapeOf(result.kind === "return" ? result.value : result);
};

// The main's header the wrapper renames, whether it is fn!, and the caps it requires, without their braces.
interface Header { readonly text: string; readonly bang: string; readonly effects: string }
const headerOf = (source: string, written: Readonly<RegExp>): Header => {
  const header = written.exec(source);
  if (header === null) { throw new Error("the program's main header has no parameters to read"); }
  const groups: Readonly<Partial<Record<string, string>>> = header.groups ?? {};
  return { text: header[0], bang: groups.bang ?? "", effects: groups.effects?.slice(1, -1).trim() ?? "" };
};
const requirements = (first: string, effects: string): string => [first, effects].filter((part) => part !== "").join(", ");

// An LTIR or LMIR main that reports each item the program's main returns as a note of one test.
const ltirWrapper = (source: string, shape: Shape): string => {
  const kinds = flat(shape);
  const { text, bang, effects } = headerOf(source, /^fn(?<bang>!?) main\s*(?<effects>\{[^}]*\})?\s*\(\)/mu);
  if (kinds.some((kind) => kind !== "String")) { throw new Error("an LTIR main reported through TestReporter returns Strings"); }
  const notes = kinds.map((_kind, index) => `let _ = perform ${reporter}\`note\`(\`result\`, item${index}) in `).join("");
  const single = kinds.length === 1;
  const reported = single ? `let item0 = ${subject}() in ${notes}` : `let items = ${subject}() in items match { case ${pattern(shape, 0)} => ${notes}`;
  const finish = `perform ${reporter}\`finish\`()${single ? "" : " }"}`;
  const renamed = source.replace(text, text.replace(" main", ` ${subject}`));
  return `${renamed}\n${reporterDeclaration}\nfn${bang} main {${requirements(reporter, effects)}} (): return () :=\n  let _ = perform ${reporter}\`start\`(\`result\`) in ${reported}${finish}\n`;
};

// A Lumo #[test] fn that reports each item the program's main returns as a note.
const lumoWrapper = (source: string, shape: Shape): string => {
  const kinds = flat(shape);
  const { text, effects } = headerOf(source, /^fn main(?<effects>\{[^}]*\})?\(\)/mu);
  const names = kinds.map((_kind, index) => `item${index}`);
  const notes = names.map((name, index) => `test.Test.note("result", ${kinds[index] === "String" ? name : `${name}.to_string()`});`).join(" ");
  const bound = `let ${pattern(shape, 0)} = ${subject}();`;
  const renamed = source.replace(text, text.replace("fn main", `fn ${subject}`));
  return `import std.test\n${renamed}\n#[test]\nfn result{${requirements("test.Test", effects)}}() = { ${bound} ${notes} }\n`;
};

// What the program wrote, then each reported item on a line, as it would print them; undefined when the test did not pass.
const printed = (stdout: string): string | undefined => {
  const report = /^test result\n(?<body>[\s\S]*?)^ {2}ok\n/mu.exec(stdout)?.groups?.body;
  if (report === undefined) { return undefined; }
  const [written = "", ...values] = report.split(/^ {2}result: /mu);
  return [written, ...values].join("");
};

/**
 * Runs a program under lumo test through a wrapper that reports, through std.test's TestReporter, each String or integer its main
 * returns, and gives what the program wrote followed by those values a line each, as the harness compares them.
 * @param {string} target The target.
 * @param {string} file The Lumo, LTIR or LMIR file.
 * @param {Readonly<Record<string, string | undefined>>} environment Variables the run adds, such as LUMO_CHECK.
 * @returns {Promise<{ readonly stdout: string; readonly stderr: string }>} The values and the run's stderr.
 */
let wrappers = 0;
const writeWhole = async (file: string, text: string): Promise<void> => {
  wrappers += 1;
  const aside = `${file}.${process.pid}.${wrappers}`;
  await writeFile(aside, text);
  await rename(aside, file);
};

// Writes the wrapper beside the other runs' output, named after the program alone, and gives its path and items. Every
// Target compiles the same module, so a program's compile for one target is kept for the next. The wrapper is written aside
// And renamed, so a test that wraps the same program at once reads a whole file.
const wrap = async (file: string): Promise<{ readonly wrapped: string; readonly kinds: readonly string[] }> => {
  const dialect = dialectOf(file);
  const source = await readFile(file, "utf8");
  const shape = shapeOfMain(source, dialect, await readCoreModules());
  const kinds = flat(shape);
  await mkdir(output, { recursive: true });
  const wrapped = path.resolve(output, `${path.basename(file, path.extname(file))}-reported.${dialect}`);
  await writeWhole(wrapped, kinds.length === 0 ? source : (dialect === "lumo" ? lumoWrapper : ltirWrapper)(source, shape));
  return { wrapped, kinds };
};

const reported = async (target: string, file: string, environment: Readonly<Record<string, string | undefined>> = {}): Promise<{ readonly stdout: string; readonly stderr: string }> => {
  const { wrapped, kinds } = await wrap(file);
  const { stdout, stderr } = await lumo([kinds.length === 0 ? "run" : "test", "--target", target, wrapped], { ...process.env, ...environment });
  const values = kinds.length === 0 ? stdout : printed(stdout);
  if (values === undefined) { throw new Error(`the reporting test did not pass:\n${stdout}${stderr}`); }
  return { stdout: values, stderr };
};

export { executeFile, reported };
