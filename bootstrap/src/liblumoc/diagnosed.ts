// What is wrong with a program as values, at places in its files.
import type { Diagnostic, Module } from "#src/liblumoc/types.ts";
import { CompileError } from "#src/compile-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import { ModuleError } from "#src/module-error.ts";
import { ModuleText } from "#src/liblumoc/module-text.ts";
import type { Place } from "#src/liblumoc/module-text.ts";

// The text of each module, by name.
type Texts = Readonly<ReadonlyMap<string, Readonly<ModuleText>>>;
// A step's value, or undefined with what is wrong with the program it was given.
interface Diagnosed<Value> { readonly diagnostics: readonly Diagnostic[]; readonly value: Value | undefined }

const textsOf = (modules: readonly Pick<Module, "files" | "name">[]): Texts => new Map(modules.map(({ name, files }) => [name, new ModuleText(name, files)]));

// Where the name an error is about is declared, in the same module, said with the error: an editor and a command line show
// Its message alone.
const declaredAt = (error: Readonly<CompileError>, text: Readonly<ModuleText> | undefined, at: Readonly<Place> | undefined): string => {
  const place = error instanceof LumoSyntaxError && error.declared !== undefined ? text?.place(error.declared) : undefined;
  return place === undefined ? "" : ` (declared at ${place.file === at?.file ? "" : `${place.file}:`}${place.line}:${place.column})`;
};

// An error as a diagnostic, at its place in the file it is in, or thrown on when it is not the program's.
const diagnosticOf = (error: unknown, texts: Texts, root: string): Diagnostic => {
  const [module, cause] = error instanceof ModuleError ? [error.module, error.cause] : [root, error];
  if (!(cause instanceof CompileError)) { throw error; }
  const text = texts.get(module);
  const at = cause.loc === undefined ? undefined : text?.place(cause.loc);
  return { severity: "error", message: `${cause.said}${declaredAt(cause, text, at)}`, ...at === undefined ? {} : { at } };
};

/**
 * Runs a step of compiling.
 * @param {Texts} texts - The modules the step reads.
 * @param {string} root - The module an error that names none is in.
 * @param {() => Value} step - The step.
 * @returns {Diagnosed<Value>} Its value, or the program's error it threw; any other goes out as it is.
 */
const diagnosed = <Value>(texts: Texts, root: string, step: () => Value): Diagnosed<Value> => {
  try {
    return { diagnostics: [], value: step() };
  } catch (error) {
    return { diagnostics: [diagnosticOf(error, texts, root)], value: undefined };
  }
};

/**
 * A diagnostic as a line of text: `file:line:column: message`.
 * @param {Diagnostic} diagnostic - The diagnostic.
 * @returns {string} The line.
 */
const show = ({ at, message }: Diagnostic): string => at === undefined ? message : `${at.file}:${at.line}:${at.column}: ${message}`;

export { diagnosed, show, textsOf };
export type { Texts };
