import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { check } from "../src/check.ts";
import { emit } from "../src/emit.ts";
import { parse } from "../src/parse.ts";
import { io } from "../runtime/io.ts";

test("emit produces executable TypeScript for every example", async () => {
  for (const name of ["hello", "list", "loop", "handle", "mutual"]) {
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

test("handle extension keeps original abort tokens and lets the right bundle win", async () => {
  const effectType = "thunk bundle { `print`: (String) -> return () }";
  const sources = [
    {
      expected: "outer",
      source: `fn main(io: ${effectType}): return String :=
        let _ = drop io in
        handle outer = bundle { \`escape\`: fn(value: String): return String := abort value } in
        handle inner = outer and bundle { \`keep\`: fn(value: String): return String := return value } in
        inner\`escape\`(\`outer\`)`,
    },
    {
      expected: "right",
      source: `fn main(io: ${effectType}): return String :=
        let _ = drop io in
        handle left = bundle { \`pick\`: fn(): return String := return \`left\` } in
        handle merged = left and bundle { \`pick\`: fn(): return String := return \`right\` } in
        merged\`pick\`()`,
    },
  ];
  for (const { expected, source } of sources) {
    const program = parse(source);
    check(program);
    const module = await import(`data:text/javascript,${encodeURIComponent(emit(program))}`) as { main: (effects: typeof io) => string };
    assert.equal(module.main(io), expected);
  }
});
