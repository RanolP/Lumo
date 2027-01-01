// The compiler's inner steps as its tests call them, with the handler every test of a process shares unless it gives its
// Own, so that core and std are compiled once.
import { coreName, linkLmir as link } from "#src/link.ts";
import { parse, parseLmir } from "#src/parse.ts";
import type { LinkOptions } from "#src/lumo/config.ts";
import type { ModuleSource } from "#src/link.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { annotateAbortOwed } from "#src/lowering/abort-cleanup.ts";
import { check } from "#src/typing/program.ts";
import { finishLmir } from "#src/finish.ts";
import { remembering } from "#src/query.ts";
import { rendering } from "#src/lumo/anchors.ts";

type Dialect = "lmir" | "ltir" | "lumo";
type Given = Partial<LinkOptions>;

const queries = remembering();

const linkLmir = (modules: readonly ModuleSource[], root: string, options: Given = {}): ReturnType<typeof link> => link(modules, root, { queries, ...options });

// Links Lumo modules, checks the program and lowers it to LTIR.
const linkLumo = (modules: readonly ModuleSource[], root: string, options: Given = {}): TypedProgram => {
  const program = linkLmir(modules, root, options);
  return rendering(new Map(modules.map((module) => [module.name, module.source])), () => finishLmir(program, options.queries ?? queries));
};

/**
 * Parses, checks, and for LMIR lowers, re-checks and annotates what each abort owes.
 * @param {string} source The program text.
 * @param {Dialect} dialect Which language the text is written in.
 * @param {object} options What linking takes, the module name used in variant tags, and core's source or the sources of core
 * And its submodules, which a Lumo program links when given.
 * @returns {TypedProgram} The checked LTIR program.
 */
const toLtir = (source: string, dialect: Dialect, options: Given & { readonly moduleName?: string; readonly core?: string | readonly ModuleSource[] } = {}): TypedProgram => {
  if (dialect === "ltir") { return annotateAbortOwed(check(parse(source))); }
  if (dialect === "lmir") { return finishLmir(parseLmir(source), options.queries ?? queries); }
  const { moduleName: name = "main", core = [] } = options;
  return linkLumo([{ name, source, package: name }, ...typeof core === "string" ? [{ name: coreName, source: core, package: coreName }] : core], name, options);
};

export { linkLmir, linkLumo, queries, toLtir };
export type { Dialect };
