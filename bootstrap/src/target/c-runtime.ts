import type { LipirFunction, Type } from "#src/lipir/syntax.ts";
import { ioCapabilities, requiredCaps } from "#src/target/c-io.ts";
import type { CProgram } from "#src/target/c-program.ts";
import type { CSignature } from "#src/target/c-types.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { expand } from "#src/lipir/types.ts";
import { externCapabilities } from "#src/target/c-extern.ts";
import { functionShape } from "#src/target/c-program.ts";
import { integerCapabilities } from "#src/target/c-integer.ts";
import { layoutCapabilities } from "#src/target/c-layout.ts";
import { textCapabilities } from "#src/target/c-text.ts";

// The caps the runtime hands main, by evidence key or cap name; `required` names the caps main requires.
const runtimeCapabilities = (program: Readonly<CProgram>, required: Readonly<ReadonlySet<string>>): Readonly<ReadonlyMap<string, string>> =>
  new Map([...integerCapabilities(program), ...textCapabilities(program), ...ioCapabilities(program), ...externCapabilities(program, required)]);

// The runtime's cap main takes as a named cap parameter.
const mainParameter = (program: Readonly<CProgram>, values: Readonly<ReadonlyMap<string, string>>, type: Type): string => {
  const cap = expand(program.types.declared, type);
  if (cap.kind !== "cap") {throw new Error("internal error: main takes a value parameter");}
  const args = cap.args.map((item) => ({ kind: "name", name: item.kind === "int" || item.kind === "builtin" ? item.name : "?", args: [], loc: { line: 1, column: 1 } }) as const);
  return values.get(evidenceName(program.aliases, { capability: cap.name, args, loc: { line: 1, column: 1 } })) ?? values.get(cap.name) ?? "NULL";
};

// What main is called with after its self: its evidence record of the runtime's caps and the caps it takes by name.
const mainArguments = (program: Readonly<CProgram>, main: Readonly<LipirFunction>, shape: Readonly<CSignature>): readonly string[] => {
  const required = requiredCaps(shape);
  const values = new Map([...runtimeCapabilities(program, required), ...layoutCapabilities(program, main.evidence.type)]);
  for (const { key = "", type } of shape.evidence.fields) {program.give(key, values.get(key) ?? values.get(type.key.slice("cap ".length)) ?? "NULL");}
  const evidence = shape.evidence.fields.map(({ key = "", name }) => `.${name} = ${program.given(key) ?? "NULL"}`);
  const record = shape.evidence.native === undefined || shape.evidence.fields.length === 0 ? "NULL" : `&(${shape.evidence.native.replace(/\s*\*$/u, "")}){${evidence.join(", ")}}`;
  return [record, ...main.parameters.map(({ type }) => mainParameter(program, values, type))];
};

/**
 * Main and the C arguments it is called with. The caps of its evidence are the ones the platform gives the whole program
 * (lipir.typ 정적 연결), which the code of every function names, so this comes before that code.
 * @param {CProgram} program The program.
 * @param {string} name Main's LTIR name.
 * @returns {{ main: LipirFunction, args: readonly string[] } | undefined} Main and its arguments, if the program has one.
 */
const entryOf = (program: Readonly<CProgram>, name: string): { readonly main: LipirFunction; readonly args: readonly string[] } | undefined => {
  const main = program.functions.get(program.lipir.exports.get(name) ?? "");
  return main && { main, args: mainArguments(program, main, functionShape(program, main)) };
};

export { entryOf };
export { takesArguments } from "#src/target/c-io.ts";
