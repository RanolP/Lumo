import { mkdir, readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import path from "node:path";
import { reported } from "./reported.ts";

// The C tests assert what allocates, not how much a whole run does: a run's total also counts what the test runner
// Around the program allocates, which changes whenever an optimization reaches the runner. So a test runs a program
// Twice, at two sizes or with and without one operation, and asserts on the difference, where the runner's share and
// Every other constant cancels out.
const output = path.resolve(import.meta.dirname, "..", "out");

/**
 * Reads the allocation count a C run reports under LUMO_CHECK and LUMO_STATS, after asserting it left no live object.
 * @param {string} stderr The run's stderr.
 * @returns {number} The allocations the run made.
 */
const allocations = (stderr: string): number => {
  const count = /^lumo: 0 live objects\nlumo: (?<count>\d+) allocations\n$/u.exec(stderr)?.groups?.count;
  assert.ok(count !== undefined, `expected no live object and an allocation count, got:\n${stderr}`);
  return Number(count);
};

// A text of a program and what replaces it; the text must occur there exactly once.
type Replacement = readonly [from: string, to: string];
// What a variant of a fixture must print, and the replacements that make it.
interface Variant { readonly printed: string; readonly replacements?: readonly Replacement[] }

/**
 * The source with each replacement made, failing when a text does not occur exactly once, so a fixture that changes
 * Cannot silently leave a variant equal to the original.
 * @param {string} source The program.
 * @param {readonly Replacement[]} replacements The texts to replace, in order.
 * @returns {string} The varied program.
 */
const varied = (source: string, replacements: readonly Replacement[]): string => {
  let text = source;
  for (const [from, to] of replacements) {
    const parts = text.split(from);
    assert.equal(parts.length - 1, 1, `expected one occurrence of ${JSON.stringify(from)}`);
    text = parts.join(to);
  }
  return text;
};

/**
 * Runs a variant of a fixture on the C target, written beside the other runs' output, asserts what it prints and that it
 * Leaves no live object, and gives its allocation count.
 * @param {string} file The fixture.
 * @param {string} name What tells the variant apart, put in its file name.
 * @param {Variant} variant What the variant must print, and the texts to replace in order; none runs the fixture as it is.
 * @returns {Promise<number>} The allocations the run made.
 */
const allocated = async (file: string, name: string, { printed, replacements = [] }: Variant): Promise<number> => {
  await mkdir(output, { recursive: true });
  const extension = path.extname(file);
  const written = path.resolve(output, `${path.basename(file, extension)}-${name}${extension}`);
  await writeFile(written, varied(await readFile(file, "utf8"), replacements));
  const { stdout, stderr } = await reported("c", written, { LUMO_CHECK: "1", LUMO_STATS: "1" });
  assert.equal(stdout, printed);
  return allocations(stderr);
};

export { allocated, allocations, varied };
export type { Replacement, Variant };
