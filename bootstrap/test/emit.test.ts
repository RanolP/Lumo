import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { check } from "#src/typing/program.ts";
import { emit } from "#src/target/javascript.ts";
import { parse } from "#src/parse.ts";
import { io } from "#runtime/io.ts";

test("emit produces executable TypeScript for every example", async () => {
  for (const name of ["hello", "list", "loop", "with", "handler-reuse", "mutual"]) {
    const source = await readFile(new URL(`../examples/${name}.ltir`, import.meta.url), "utf8");
    const program = parse(source);
    check(program);
    const output = emit(program);
    const module = await import(`data:text/javascript,${encodeURIComponent(output)}`) as { main: (effects: typeof io) => unknown };
    assert.equal(typeof module.main, "function", name);
    module.main(io);
  }
});

test("emit lowers a recursive join point to a loop", async () => {
  const source = await readFile(new URL("../examples/loop.ltir", import.meta.url), "utf8");
  const output = emit(parse(source));
  assert.match(output, /while \(true\)/u);
  assert.match(output, /continue \$ltir_loop_/u);
});

test("with abort ends the installed boundary", async () => {
  const source = await readFile(new URL("../examples/with.ltir", import.meta.url), "utf8");
  const output: string[] = [];
  const effects = () => ({ Console: { print: (_capabilities: typeof effects, value: string): void => { output.push(value); } } });
  const program = parse(source);
  check(program);
  const module = await import(`data:text/javascript,${encodeURIComponent(emit(program))}`) as { main: (argument: typeof effects) => unknown };
  module.main(effects);
  assert.deepEqual(output, ["empty list"]);
});

test("a returning handler clause resumes the with body", async () => {
  const source = "cap Resume { `resume`: (String) -> return String } fn main (): return String := with handler[String] { Resume { `resume`: fn(value: String): return String := return value } } in perform Resume`resume`(`resumed`)";
  const program = parse(source);
  check(program);
  const module = await import(`data:text/javascript,${encodeURIComponent(emit(program))}`) as { main: (effects: typeof io) => string };
  assert.equal(module.main(io), "resumed");
});

test("a handler returned by another function aborts to its installing with", async () => {
  const source = await readFile(new URL("../examples/handler-reuse.ltir", import.meta.url), "utf8");
  const output: string[] = [];
  const effects = () => ({ Console: { print: (_capabilities: typeof effects, value: string): void => { output.push(value); } } });
  const program = parse(source);
  check(program);
  const module = await import(`data:text/javascript,${encodeURIComponent(emit(program))}`) as { main: (argument: typeof effects) => unknown };
  module.main(effects);
  assert.deepEqual(output, ["none"]);
});
