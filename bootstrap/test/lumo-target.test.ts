import assert from "node:assert/strict";
import { checkLmir } from "#src/typing/program.ts";
import { parse } from "#src/parse.ts";
import { print } from "#src/print.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const load = async (fixture: string): Promise<string> => {
  const source = await readFile(new URL(`fixtures/lumo-target-${fixture}.lmir`, import.meta.url), "utf8");
  return source;
};

await Promise.all(([
  ["id", "identity preserves the capture of a value holding a boxed computation"],
  ["register", "a boxed callback argument is thunked and forced when called"],
  ["map", "map receives a function computation without a thunk"],
  ["nested-call", "a nested call binds its computed argument without a thunk"],
] satisfies readonly (readonly [string, string])[]).map(async ([fixture, name]: readonly [string, string]) => {
  await test(`Lumo target: ${name}`, async () => {
    const source = await load(fixture);
    checkLmir(parse(source));
    const printed = print(parse(source));
    checkLmir(parse(printed));
  });
}));

await test("Lumo target: identity cannot discard its result capture", async () => {
  const source = await load("id");
  const withoutResultCapture = source.replace("return T at {v} :=", "return T :=");
  assert.throws(() => checkLmir(parse(withoutResultCapture)), {
    message: "3:26: return T at {@1} is local to the scope @1 and cannot be returned or stored out of it; expected return T",
  });
});
