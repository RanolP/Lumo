// A caller's program, as the linker takes it.
import { coreName, linkLmir } from "#src/link.ts";
import type { LinkOptions } from "#src/lumo/config.ts";
import { MisuseError } from "#src/liblumoc/misuse-error.ts";
import type { ModuleSource } from "#src/link.ts";
import type { Program } from "#src/liblumoc/types.ts";
import type { Texts } from "#src/liblumoc/diagnosed.ts";
import { rendering } from "#src/lumo/anchors.ts";

type Lmir = ReturnType<typeof linkLmir>;

/**
 * Throws MisuseError for a program that no text of its author's could mend, since whoever called put it together wrong.
 * @param {Program} program - The program.
 */
const assembled = ({ root, modules }: Program): void => {
  const names = modules.map(({ name }) => name);
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice !== undefined) { throw new MisuseError(`the program has two modules named ${twice}`); }
  const missing = [root, coreName].find((name) => !names.includes(name));
  if (missing !== undefined) { throw new MisuseError(`the program has no module ${missing}, ${missing === root ? "its root" : "which every program links"}`); }
};

/**
 * Links a program and hands its LMIR to a step, whose errors then are at their place in a module.
 * @param {Program} program - The program.
 * @param {Texts} texts - Its modules' texts.
 * @param {LinkOptions} options - What the linker takes.
 * @returns {(step: (lmir: Lmir) => Result) => Result} What runs a step on the LMIR, and gives what it does.
 */
const linked = ({ modules, root }: Program, texts: Texts, options: LinkOptions): (<Result>(step: (lmir: Readonly<Lmir>) => Result) => Result) => {
  const sources: readonly ModuleSource[] = modules.map(({ name, package: owner, scope = {} }) => ({ name, package: owner, source: texts.get(name)?.text ?? "", scope }));
  const lmir = linkLmir(sources, root, options);
  return (step) => rendering(new Map(sources.map(({ name, source }) => [name, source])), () => step(lmir));
};

export { assembled, linked };
