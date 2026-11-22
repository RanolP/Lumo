import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "../src/parse.ts";

test("parse follows the LTIR declaration and escaped-tag notation", () => {
  const program = parse("type T = ``a`b``\nfn main(x: T): return T := return x");
  assert.equal(program.declarations.length, 2);
  const declaration = program.declarations[0];
  assert.equal(declaration?.kind, "typeDeclaration");
  if (declaration?.kind === "typeDeclaration") assert.equal(declaration.body.kind === "tag" && declaration.body.value, "a`b");
});

test("parse errors include line and column", () => {
  assert.throws(() => parse("fn main(: return () := return ()"), /1:9:/u);
});
