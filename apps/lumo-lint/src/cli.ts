#!/usr/bin/env node
// Lumo-lint check [paths…] runs the lint rules; lumo-lint fmt [--check] [paths…] formats (tooling.typ, lumo-lint).
import { Syntax, syntaxOf } from "lumo-ide/src/syntax.ts";
import { readFile, writeFile } from "node:fs/promises";
import type { Caches } from "lumo-ide/src/cache.ts";
import type { Checked } from "lumo-ide/src/check.ts";
import type { Diagnostic } from "lumo-ide/src/diagnostic.ts";
import type { LineIndex } from "lumo-ide/src/text.ts";
import { Workspace } from "lumo-ide/src/project.ts";
import { analyzeSyntax } from "lumo-ide/src/analyze.ts";
import { checkFile } from "lumo-ide/src/check.ts";
import { format } from "lumo-ide/src/fmt.ts";
import { lumoFiles } from "#lint/files.ts";
import { openCaches } from "lumo-ide/src/cache.ts";

const usage = "usage: lumo-lint check [paths…] | lumo-lint fmt [--check] [paths…]";
const usageError = 2;
// The arguments after node and the script.
const firstArgument = 2;

const relative = (file: string): string => file.replace(`${process.cwd()}/`, "");

const show = (diagnostic: Readonly<Diagnostic>, lines: Readonly<LineIndex>): string => {
  const { line, character } = lines.position(diagnostic.range.start);
  const rule = diagnostic.code === undefined ? "" : `(${diagnostic.code}) `;
  return `${relative(diagnostic.path)}:${line + 1}:${character + 1}: ${diagnostic.severity} ${rule}${diagnostic.message}`;
};

// Checks each package once, by its root, however many of its files are linted, with the machine's caches.
const checker = (workspace: Readonly<Workspace>, caches: Readonly<Promise<Caches | undefined>>): ((file: string) => Promise<Checked>) => {
  const packages = new Map<string, Promise<Checked>>();
  return async (file) => {
    const { root } = await workspace.projectOf(file);
    const known = packages.get(root) ?? checkFile(workspace, file, await caches);
    packages.set(root, known);
    return known;
  };
};

// The tree is the one the typed rules walked, when the check ran them in this process and it is still in memory.
const lintOne = async (file: string, checked: (file: string) => Promise<Checked>, caches: Readonly<Promise<Caches | undefined>>): Promise<readonly Diagnostic[]> => {
  const found = await checked(file);
  const opened = await caches;
  const syntax = syntaxOf(await readFile(file, "utf8"), opened?.lint);
  const diagnostics = analyzeSyntax(file, syntax, found);
  for (const diagnostic of diagnostics) { process.stdout.write(`${show(diagnostic, syntax.lines)}\n`); }
  return diagnostics;
};

// Files run one after another, so a package is checked once and the output keeps file order.
const check = async (files: readonly string[]): Promise<number> => {
  const caches = openCaches();
  const checked = checker(new Workspace(), caches);
  const lintFrom = async (index: number): Promise<boolean> => {
    const file = files.at(index);
    if (file === undefined) { return false; }
    const diagnostics = await lintOne(file, checked, caches);
    const failed = diagnostics.some((diagnostic) => diagnostic.severity !== "info");
    return await lintFrom(index + 1) || failed;
  };
  return Number(await lintFrom(0));
};

// A file with syntax errors is not formatted: it is reported, and stays as it is.
const unformatted = (file: string, text: string): string => {
  process.stderr.write(`${relative(file)}: not formatted: it has syntax errors\n`);
  return text;
};

// Whether a file is formatted, after writing it formatted unless checkOnly.
const fmtOne = async (file: string, checkOnly: boolean): Promise<boolean> => {
  const text = await readFile(file, "utf8");
  const syntax = new Syntax(text);
  const formatted = format(syntax) ?? unformatted(file, text);
  if (formatted === text) { return syntax.errors.length === 0; }
  if (checkOnly) {
    process.stdout.write(`${relative(file)}\n`);
    return false;
  }
  await writeFile(file, formatted);
  return true;
};

const fmt = async (files: readonly string[], checkOnly: boolean): Promise<number> => {
  // Files are formatted in parallel; each is read and written once.
  const formatted = await Promise.all(files.map(async (file) => {
    const done = await fmtOne(file, checkOnly);
    return done;
  }));
  return Number(formatted.includes(false));
};

const run = async (argv: readonly string[]): Promise<number> => {
  const [command, ...rest] = argv;
  const files = await lumoFiles(rest.filter((argument) => argument !== "--check"), process.cwd());
  if (command === "check") { return check(files); }
  if (command === "fmt") { return fmt(files, rest.includes("--check")); }
  process.stderr.write(`${usage}\n`);
  return usageError;
};

process.exitCode = await run(process.argv.slice(firstArgument));
