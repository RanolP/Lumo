import { Syntax } from "#lint/syntax.ts";
import { Workspace } from "#lint/project.ts";
import { analyzeSyntax } from "#lint/analyze.ts";
import assert from "node:assert/strict";
import { checkFile } from "#lint/check.ts";
import { coreModules } from "lumo-bootstrap/src/core-files.ts";
import { format } from "#lint/fmt.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

// Core and std, which ship with the toolchain, are the rules' first corpus (tooling.typ, lumo-lint).
const libraries = await coreModules();
const files = libraries.flatMap((module) => module.files);

await test("core and std are formatted", async () => {
  const unformatted = await Promise.all(files.map(async (file) => {
    const text = await readFile(file, "utf8");
    return format(new Syntax(text)) === text ? [] : [file];
  }));
  assert.deepEqual(unformatted.flat(), []);
});

await test("core and std check without findings", async () => {
  const workspace = new Workspace();
  const found = await Promise.all(files.map(async (file) => {
    const diagnostics = analyzeSyntax(file, new Syntax(await readFile(file, "utf8")), await checkFile(workspace, file));
    return diagnostics.map((diagnostic) => `${file}: ${diagnostic.message}`);
  }));
  assert.deepEqual(found.flat(), []);
});
