import assert from "node:assert/strict";
import { check } from "#src/typing/program.ts";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { io } from "#runtime/io.ts";
import { parse } from "#src/parse.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

// The effects a recording run passes to main: a console whose prints land in output.
interface ConsoleEffects { readonly Console: { readonly print: (capabilities: unknown, value: string) => void } }
interface Recording { readonly effects: () => ConsoleEffects; readonly output: readonly string[] }
// The main function of an emitted module, called with the effects bundle it receives.
type Main = (effects: unknown) => unknown;

const recording = (): Recording => {
  const output: string[] = [];
  return { effects: () => ({ Console: { print: (_capabilities: unknown, value: string): void => { output.push(value); } } }), output };
};

const compileSource = (source: string): string => emit(check(parse(source)));

const compileExample = async (name: string): Promise<string> => {
  const source = await readFile(new URL(`../examples/${name}.ltir`, import.meta.url), "utf8");
  return compileSource(source);
};

// Loads emitted JavaScript as a module and checks that it exports a main function.
const emittedMain = async (output: string, label: string): Promise<Main> => {
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(output)}`);
  assert.ok(module, label);
  return module.main;
};

await test("emit produces executable TypeScript for every example", async () => {
  const names = ["hello", "list", "loop", "with", "handler-reuse", "mutual"];
  const mains = await Promise.all(names.map(async (name) => emittedMain(await compileExample(name), name)));
  for (const main of mains) {main(io);}
});

await test("emit lowers a recursive join point to a loop", async () => {
  const output = await compileExample("loop");
  assert.match(output, /while \(true\)/u);
  assert.match(output, /continue \$ltir_loop_/u);
});

await test("with abort ends the installed boundary", async () => {
  const { effects, output } = recording();
  const main = await emittedMain(await compileExample("with"), "with");
  main(effects);
  assert.deepEqual(output, ["empty list"]);
});

await test("a returning handler clause resumes the with body", async () => {
  const source = "cap Resume { `resume`: fn (String) -> return String } fn main (): return String := with { {c1: Resume} = handler[String] { Resume { `resume`: fn(value: String): return String := return value } } } in perform c1`resume`(`resumed`)";
  const main = await emittedMain(compileSource(source), "resume");
  assert.equal(main(io), "resumed");
});

await test("a handler returned by another function aborts to the with that fixed its boundary", async () => {
  const { effects, output } = recording();
  const main = await emittedMain(await compileExample("handler-reuse"), "handler-reuse");
  main(effects);
  assert.deepEqual(output, ["none"]);
});
