import type { Built, Input, Options, Program, TextProgram } from "#src/liblumoc/types.ts";
import { assembled, linked } from "#src/liblumoc/program.ts";
import { diagnosed, textsOf } from "#src/liblumoc/diagnosed.ts";
import { parse, parseLmir } from "#src/parse.ts";
import { Ltir } from "#src/liblumoc/ltir.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { annotateAbortOwed } from "#src/lowering/abort-cleanup.ts";
import { check } from "#src/typing/program.ts";
import { finishLmir } from "#src/finish.ts";

type Diagnosed = ReturnType<typeof diagnosed<TypedProgram>>;

const ofText = ({ dialect, file }: TextProgram, { queries }: Options): Diagnosed => diagnosed(textsOf([{ name: "", files: [file] }]), "", () => (dialect === "ltir" ? annotateAbortOwed(check(parse(file.text))) : finishLmir(parseLmir(file.text), queries)));

const ofModules = (program: Program, options: Options): Diagnosed => {
  assembled(program);
  const texts = textsOf(program.modules);
  return diagnosed(texts, program.root, () => linked(program, texts, options)((lmir) => finishLmir(lmir, options.queries)));
};

/**
 * Checks a program and compiles it to LTIR, which every target is emitted from.
 * @param {Input} input - A Lumo program, or one file of LMIR or LTIR.
 * @param {Options} options - The handler of the compiler's queries.
 * @returns {Built} What is wrong with it, or its LTIR.
 */
export const build = (input: Input, options: Options): Built => {
  const { diagnostics, value } = "dialect" in input ? ofText(input, options) : ofModules(input, options);
  return { diagnostics, ltir: value === undefined ? undefined : new Ltir(value, input.root) };
};
