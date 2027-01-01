// One of the processes all.ts starts. It imports test files one after another, each the first of the queue that no other
// Worker has taken, until none is left. Taking a file makes a folder named after it, which one process alone can do.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const { LUMO_TEST_QUEUE: queue = "", LUMO_TEST_FILES: files = "[]" } = process.env;

const taken = async (file: string): Promise<boolean> => {
  try {
    await mkdir(path.join(queue, path.basename(file)));
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") { return false; }
    throw error;
  }
};

// Imports the file, whose tests then run, unless another worker has it.
const ran = async (file: string): Promise<void> => {
  if (!await taken(file)) { return; }
  try {
    await import(pathToFileURL(file).href);
  } catch (error) {
    await test(file, () => { throw error; });
  }
};

const ranInOrder = async (left: readonly string[]): Promise<void> => {
  const file = left.at(0);
  if (file === undefined) { return; }
  await ran(file);
  await ranInOrder(left.slice(1));
};

const names: unknown = JSON.parse(files);
await ranInOrder(Array.isArray(names) ? names.map(String) : []);
