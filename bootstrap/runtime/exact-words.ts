import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { textOf } from "#runtime/os-string.ts";
import { tmpdir } from "node:os";

// What Node puts in process.argv for a byte that is not UTF-8.
const replacement = "\u{FFFD}";

// The words of Linux's /proc/self/cmdline, each of which ends with a NUL.
const cmdlineWords = (): readonly (readonly number[])[] => {
  const all = readFileSync("/proc/self/cmdline");
  const words: (readonly number[])[] = [];
  for (let end = all.indexOf(0), from = 0; end !== -1; end = all.indexOf(0, from)) {
    words.push([...all.subarray(from, end)]);
    from = end + 1;
  }
  return words;
};

const has = <Key extends string>(value: unknown, key: Key): value is Readonly<Record<Key, unknown>> => typeof value === "object" && value !== null && key in value;
const commandLine = (report: unknown): readonly string[] => {
  const words: unknown = has(report, "header") && has(report.header, "commandLine") ? report.header.commandLine : [];
  return Array.isArray(words) ? words.map(String) : [];
};
// The command line in Node's diagnostic report, which writes to its file the bytes it was given. Node offers it only as a
// File, and says on standard error that it wrote one.
const reportWords = (): readonly (readonly number[])[] => {
  const directory = mkdtempSync(path.join(tmpdir(), "lumo-argv-"));
  try {
    Object.assign(process.report, { directory, excludeEnv: true, excludeNetwork: true, compact: true });
    // Latin-1 reads each byte as one character, so none is lost on the way through JSON.
    const file = path.join(directory, process.report.writeReport("argv.json"));
    return commandLine(JSON.parse(readFileSync(file, "latin1"))).map((word) => Buffer.from(word, "latin1").toJSON().data);
  } finally { rmSync(directory, { recursive: true, force: true }); }
};

// Where the bytes the process was started with may still be. On Windows Node has replaced what is not UTF-16 before
// Either is written, so neither proves anything there.
const places: readonly (() => readonly (readonly number[])[])[] = process.platform === "win32" ? [] : [cmdlineWords, reportWords];

// The last words of place, when Node decodes each to the word given.
const found = (place: () => readonly (readonly number[])[], words: readonly string[]): readonly (readonly number[])[] | undefined => {
  try {
    const last = place().slice(-words.length);
    return last.length === words.length && last.every((bytes, at) => Buffer.from(bytes).toString("utf8") === words[at]) ? last : undefined;
  } catch { return undefined; }
};

/**
 * The bytes of the last arguments this process was started with. Node decoded them, replacing what is not UTF-8 with
 * U+FFFD, so a word without U+FFFD is exact, and the others are read again from where their bytes still are.
 * @param {readonly string[]} words The last arguments, as process.argv has them.
 * @returns {readonly (readonly number[])[]} The bytes of each word.
 */
const exactWords = (words: readonly string[]): readonly (readonly number[])[] => {
  if (!words.some((word) => word.includes(replacement))) { return words.map((word) => [...Buffer.from(word, "utf8")]); }
  for (const place of places) {
    const exact = found(place, words);
    if (exact !== undefined) { return exact; }
  }
  // A program started with other bytes would open other files.
  throw new Error("lumo: cannot tell the bytes of an argument that has U+FFFD");
};

// A word as the shell writes its bytes: printf's, each by its octal digits, which no locale changes. A command's output
// Loses the newlines at its end, so those stand outside it.
const octal = 8;
const octalDigits = 3;
const newline = 10;
const shellWord = (bytes: readonly number[]): string => {
  const end = bytes.findLastIndex((byte) => byte !== newline) + 1;
  const digits = bytes.slice(0, end).map((byte) => `\\${byte.toString(octal).padStart(octalDigits, "0")}`).join("");
  return `"$(printf '${digits}')"'${"\n".repeat(bytes.length - end)}'`;
};

/**
 * What to spawn for a program to get the last arguments this process was started with, byte for byte. Node gives a child
 * process only strings, as UTF-8, so when a word is not UTF-8 a shell writes the words and then becomes the program,
 * which has the shell's process, streams and signals.
 * @param {readonly string[]} command The program and the arguments that come before the words, all of them text.
 * @param {readonly string[]} words The last arguments, as process.argv has them.
 * @returns {readonly [string, readonly string[]]} The file to spawn, and its arguments.
 */
const exactCommand = (command: readonly [string, ...string[]], words: readonly string[]): readonly [string, readonly string[]] => {
  const [program, ...before] = command;
  const exact = exactWords(words);
  if (exact.every((bytes) => textOf(bytes) !== undefined)) { return [program, [...before, ...words]]; }
  return ["/bin/sh", ["-c", `exec "$@" ${exact.map((bytes) => shellWord(bytes)).join(" ")}`, "sh", ...command]];
};

export { exactCommand, exactWords };
