import { ioCapabilities, requiredCaps } from "#src/target/c-io.ts";
import type { CProgram } from "#src/target/c-program.ts";
import type { CSignature } from "#src/target/c-types.ts";
import type { LipirFunction } from "#src/lipir/syntax.ts";
import { arrayCapabilities } from "#src/target/c-array.ts";
import { externCapabilities } from "#src/target/c-extern.ts";
import { functionShape } from "#src/target/c-program.ts";
import { integerCapabilities } from "#src/target/c-integer.ts";
import { requirements } from "#src/lipir/requirements.ts";
import { textCapabilities } from "#src/target/c-text.ts";

// The caps the runtime hands main, by evidence key or cap name; `required` names the caps main requires.
const runtimeCapabilities = (program: Readonly<CProgram>, required: Readonly<ReadonlySet<string>>): Readonly<ReadonlyMap<string, string>> =>
  new Map([...integerCapabilities(program), ...textCapabilities(program), ...ioCapabilities(program), ...externCapabilities(program, required)]);

// What main is called with after its self: its evidence record and its cap parameters, all of them the runtime's.
const mainArguments = (program: Readonly<CProgram>, main: Readonly<LipirFunction>, shape: Readonly<CSignature>): readonly string[] => {
  const caps = requirements(main);
  const values = new Map([...runtimeCapabilities(program, requiredCaps(shape)), ...arrayCapabilities(program, caps)]);
  for (const { key, type } of caps) {program.give(key, values.get(key) ?? values.get(type.kind === "cap" ? type.name : "") ?? "NULL");}
  const evidence = shape.evidence.fields.map(({ key = "", name }) => `.${name} = ${program.given(key) ?? "NULL"}`);
  const record = shape.evidence.native === undefined || shape.evidence.fields.length === 0 ? "NULL" : `&(${shape.evidence.native.replace(/\s*\*$/u, "")}){${evidence.join(", ")}}`;
  return [record, ...main.parameters.map(({ key = "" }) => program.given(key) ?? "NULL")];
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
export { cActuals } from "#src/target/c-array.ts";
export { takesArguments } from "#src/target/c-io.ts";
