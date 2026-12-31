// Runs a program lumo.ts emitted, as the command line's last step does, in a process of its own: the program gets its own
// Streams, limits and exit code, and nothing it does reaches the tests.
import { readFile } from "node:fs/promises";
import { runEmitted } from "#src/run.ts";

const [target, file = "", ending, emitted = "", ...given] = process.argv.slice(process.argv.indexOf("--") + 1);

try {
  await runEmitted(target === "c" ? "c" : "ts", file, { emitted: await readFile(emitted, "utf8"), ending: ending === "test" ? "test" : "exit", given });
} catch (error: unknown) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
