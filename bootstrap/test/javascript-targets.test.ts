import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { emitArtifacts } from "#src/target/javascript.ts";
import { executeFile } from "./reported.ts";
import { fileURLToPath } from "node:url";
import { readCoreModules } from "#src/core-files.ts";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { toLtir } from "#src/compile.ts";

const examples = new URL("../examples/", import.meta.url);
const tailFixtures = ["closed-tail-fields.ltir", "generic-tail-fields.ltir", "monomorphic-tail-conversion.ltir", "polymorphic-tail-conversion.ltir"];
const io = new URL("../runtime/io.ts", import.meta.url).href;
const tsc = decodeURIComponent(new URL("../node_modules/.bin/tsc", import.meta.url).pathname);

const flags = ["--noEmit", "--strict", "--erasableSyntaxOnly", "--target", "es2024", "--module", "nodenext", "--allowJs", "false", "--checkJs", "false"];
const runner = `import { flushFiles, io } from ${JSON.stringify(io)};
import assert from "node:assert/strict";
import { inspect } from "node:util";
const expected = new Map([
  ["generic-mutual-tail.ltir", 1n],
  ["tag-record-to-int-record.ltir", 5n],
  ["tag-list-to-int-list.ltir", ["cons", 5n, "nil"]],
  ["generic-tail-fields.ltir", [[5n, 7n], ["5", 7n]]],
  ["closed-tail-fields.ltir", [5n, 7n, "ok", "7"]],
  ["monomorphic-tail-conversion.ltir", 0n],
  ["polymorphic-tail-conversion.ltir", 0n],
]);
for (const file of process.argv.slice(2)) {
  const { main } = await import(new URL(file, import.meta.url));
  const value = main(io);
  const name = file.slice("./".length).replace(/\\.(?:ts|mjs)$/, "");
  if (expected.has(name)) { assert.deepEqual(value, expected.get(name), name); }
  flushFiles();
  console.log(inspect(value, { depth: Infinity }));
}
`;

const dialectOf = (file: string): "lumo" | "lmir" | "ltir" => {
  if (file.endsWith(".lumo")) { return "lumo"; }
  return file.endsWith(".lmir") ? "lmir" : "ltir";
};

const emitExample = async ({ file, source }: Readonly<{ file: string; source: string }>, directory: string, core: Awaited<ReturnType<typeof readCoreModules>>): Promise<string> => {
  const dialect = dialectOf(file);
  const root = dialect === "lumo" ? file.slice(0, -".lumo".length) : undefined;
  const program = toLtir(await readFile(source, "utf8"), dialect, { core, moduleName: root });
  const typed = emitArtifacts(program, { root, mode: "ts" });
  const declared = emitArtifacts(program, { root, mode: "js:dts" });
  assert.equal(declared.module, emitArtifacts(program, { root, mode: "js" }).module, file);
  assert.equal(stripTypeScriptTypes(typed.module).replaceAll(/\s/gu, ""), declared.module.replaceAll(/\s/gu, ""), file);
  const name = root ?? file;
  await Promise.all([writeFile(`${directory}/${name}.ts`, typed.module), writeFile(`${directory}/${name}.mjs`, declared.module), writeFile(`${directory}/${name}.d.mts`, declared.declarations ?? assert.fail(`missing declarations for ${file}`))]);
  return name;
};

const checkArtifacts = async (directory: string, roots: readonly string[]): Promise<void> => {
  const typed = roots.map((root) => `./${root}.ts`);
  const javascript = roots.map((root) => `./${root}.mjs`);
  const declarations = roots.map((root) => `./${root}.d.mts`);
  await executeFile(tsc, [...flags, ...typed], { cwd: directory });
  await executeFile(tsc, [...flags, ...declarations, "./consumer.mts"], { cwd: directory });
  const [ts, js] = await Promise.all([executeFile(process.execPath, ["runner.mjs", ...typed], { cwd: directory }), executeFile(process.execPath, ["runner.mjs", ...javascript], { cwd: directory })]);
  assert.equal(ts.stdout, js.stdout);
  assert.equal(ts.stderr, js.stderr);
};

await test("JavaScript targets type-check and run the examples without an internal tail-group conversion, including a million mutually recursive calls", async () => {
  const directory = await mkdtemp(`${tmpdir()}/lumo-js-targets-`);
  try {
    const [core, files] = await Promise.all([readCoreModules(), readdir(examples)]);
    const inputs = files.filter((file) => /\.(?:lumo|ltir|lmir)$/u.test(file)).map((file) => ({ file, source: fileURLToPath(new URL(file, examples)) }));
    inputs.push(...tailFixtures.map((file) => ({ file, source: fileURLToPath(new URL(`fixtures/${file}`, import.meta.url)) })));
    const roots = await Promise.all(inputs.map(async (input: Readonly<{ file: string; source: string }>) => {
      const root = await emitExample(input, directory, core);
      return root;
    }));
    await Promise.all([
      writeFile(`${directory}/package.json`, '{"type":"module"}\n'),
      writeFile(`${directory}/runner.mjs`, runner),
      writeFile(`${directory}/consumer.mts`, `import { main } from "./integer-add.mjs";
import { main as generic } from "./generic-mutual-tail.ltir.mjs";
import { main as record } from "./tag-record-to-int-record.ltir.mjs";
import { main as list } from "./tag-list-to-int-list.ltir.mjs";
const evidence = () => ({});
export const result: number = main(evidence);
export const integers: [bigint, bigint] = [generic(evidence), record(evidence)];
const cons = list(evidence);
export const head: bigint | undefined = cons === "nil" ? undefined : cons[1];
`),
    ]);
    await checkArtifacts(directory, roots);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

const zedKey = JSON.stringify('Zed["name:String[]captures[]"]');

const assertHostRequirementNames = (source: string, entry: string): void => {
  const lines = source.split("\n");
  const boundary = lines.find((line) => line.startsWith(entry)) ?? assert.fail(`missing ${entry}`);
  for (const name of [zedKey, '"Extra"']) {
    assert.ok(boundary.includes(name), `missing host capability ${name}`);
    assert.ok(lines.every((line) => line === boundary || !line.includes(name)), `internal requirement name ${name}`);
  }
};

const checkEvidenceArtifacts = async (artifacts: Readonly<{ typed: string; js: string; declarations: string }>): Promise<void> => {
  const directory = await mkdtemp(`${tmpdir()}/lumo-js-evidence-`);
  try {
    const evidenceRunner = `import assert from "node:assert/strict";
const host = () => ({ Extra: { extra: () => "wrong cap" }, [${zedKey}]: { read: () => "correct cap" } });
for (const module of [await import("./compiled-ts.mts"), await import("./compiled.mjs")]) {
  assert.deepEqual(module.main(host), ["correct cap", "correct cap"]);
}`;
    const files = { "compiled-ts.mts": artifacts.typed, "compiled.mjs": artifacts.js, "compiled.d.mts": artifacts.declarations, "runner.mts": evidenceRunner };
    await Promise.all(Object.entries(files).map(async ([name, content]: readonly [string, string]) => { await writeFile(`${directory}/${name}`, content); }));
    await executeFile(tsc, [...flags, "--allowImportingTsExtensions", "--types", "node", "--typeRoots", decodeURIComponent(new URL("../node_modules/@types", import.meta.url).pathname), "./runner.mts"], { cwd: directory });
    await executeFile(process.execPath, ["runner.mts"], { cwd: directory });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

await test("JavaScript targets project wider evidence into the callee's tuple and keep requirement names at main", async () => {
  const program = toLtir([
    "cap Extra { `extra`: fn () -> return String }",
    "cap Zed[T] { `read`: fn () -> return T }",
    "fn narrow {Zed[String]} (): return String := perform Zed[String]`read`()",
    "fn invoke {Zed[String], Extra} (f: fn {Zed[String], Extra} () -> return String): return String := f()",
    "fn main {Zed[String], Extra} (): return (String, String) := let direct = narrow() in let indirect = invoke(narrow) in return (direct, indirect)",
  ].join("\n"), "ltir");
  const typed = emitArtifacts(program, { mode: "ts" }).module;
  const js = emitArtifacts(program, { mode: "js" }).module;
  const declared = emitArtifacts(program, { mode: "js:dts" });
  const declarations = declared.declarations ?? assert.fail("missing declarations");
  assert.equal(declared.module, js);
  assertHostRequirementNames(typed, "const $ltir_entry =");
  assertHostRequirementNames(js, "const $ltir_entry =");
  assertHostRequirementNames(declarations, "export declare function main(");
  await checkEvidenceArtifacts({ typed, js, declarations });
});
