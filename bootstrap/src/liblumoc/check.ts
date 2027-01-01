import type { Checked, CheckedModule, Options, Program } from "#src/liblumoc/types.ts";
import { assembled, linked } from "#src/liblumoc/program.ts";
import { diagnosed, textsOf } from "#src/liblumoc/diagnosed.ts";
import { validateLmir } from "#src/finish.ts";

/**
 * Checks a program, as far as its errors go: what an editor, a linter or a build without an artifact asks for.
 * @param {Program} program - Every module it may link, core among them.
 * @param {Options} options - The handler of the compiler's queries.
 * @returns {Checked} What is wrong with it, and each module met, to be read with its types.
 */
export const check = (program: Program, options: Options): Checked => {
  assembled(program);
  const texts = textsOf(program.modules);
  const modules = new Map<string, CheckedModule>();
  const observe = (name: string, key: string, elaborated: CheckedModule["elaborated"]): void => {
    const text = texts.get(name);
    if (text !== undefined) { modules.set(name, { name, key, text, elaborated }); }
  };
  const { diagnostics } = diagnosed(texts, program.root, () => { linked(program, texts, { ...options, observe })((lmir) => { validateLmir(lmir, options.queries); }); });
  return { diagnostics, modules };
};
