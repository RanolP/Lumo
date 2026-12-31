import { getHeapStatistics } from "node:v8";
import { exactCommand } from "../../bootstrap/runtime/exact-words.ts";
import { spawn } from "node:child_process";

// V8 sizes its heap from the machine's memory and collects lazily below that size, so a build whose live data stays
// Under a gigabyte still grew past 3 GB on a 16 GB machine. Vesta therefore runs under a heap of VESTA_HEAP_MB
// Megabytes, 1024 unless set; 0 keeps the heap V8 chose.
const defaultMegabytes = 1024;
const bytesPerMegabyte = 1_048_576;
// V8 adds the young generation to the old space the flag sets; a limit within this much of the cap is the cap.
const slackMegabytes = 256;
// Where process.argv holds what vesta was given, after node and the script, which Node makes absolute.
const given = 2;

const cap = (): number => {
  const configured = Number(process.env.VESTA_HEAP_MB ?? defaultMegabytes);
  return Number.isInteger(configured) && configured >= 0 ? configured : defaultMegabytes;
};

// The exit of a child as this process's: its code, or the signal that ended it raised again here.
const exitWith = (code: number | null, signal: NodeJS.Signals | null): number => {
  if (signal !== null) { process.kill(process.pid, signal); }
  return code ?? 1;
};

/**
 * Runs vesta again under the heap cap when this process runs under a larger heap.
 * @returns {Promise<number> | undefined} The exit code of the run under the cap, or undefined when this process is the
 * one to do the work.
 */
const underHeapCap = (): Promise<number> | undefined => {
  const megabytes = cap();
  if (megabytes === 0 || getHeapStatistics().heap_size_limit <= (megabytes + slackMegabytes) * bytesPerMegabyte) { return undefined; }
  const [file, words] = exactCommand([process.execPath, ...process.execArgv, `--max-old-space-size=${megabytes}`, ...process.argv.slice(1, given)], process.argv.slice(given));
  const child = spawn(file, words, { stdio: "inherit" });
  const { promise, resolve } = Promise.withResolvers<number>();
  child.on("exit", (code, signal) => { resolve(exitWith(code, signal)); });
  return promise;
};

export { underHeapCap };
