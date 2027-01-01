import { coreName, linkLumo } from "#src/link.ts";
import { parse, parseLmir } from "./parse.ts";
import type { LinkOptions } from "#src/lumo/config.ts";
import type { ModuleSource } from "#src/link.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { annotateAbortOwed } from "#src/lowering/abort-cleanup.ts";
import { check } from "#src/typing/program.ts";
import { finishLmir } from "#src/finish.ts";

// The module name Lumo variant tags carry when the source has no file: toLtir gets a string, not a path.
const defaultModuleName = "main";

export type Dialect = "ltir" | "lmir" | "lumo";

/**
 * Parses, checks, and for LMIR lowers, re-checks and annotates what each abort owes.
 * @param {string} source The program text.
 * @param {Dialect} dialect Which language the text is written in.
 * @param {LinkOptions} options Lumo integer options, the queries' handler, the module name used in variant tags, and core's source or the sources of
 * Core and its submodules, which a Lumo program links when given.
 * @returns {TypedProgram} The checked LTIR program.
 */
export const toLtir = (source: string, dialect: Dialect, options: LinkOptions & { readonly moduleName?: string; readonly core?: string | readonly ModuleSource[] } = {}): TypedProgram => {
  if (dialect === "ltir") {return annotateAbortOwed(check(parse(source)));}
  if (dialect === "lumo") {
    const name = options.moduleName ?? defaultModuleName;
    const core = typeof options.core === "string" ? [{ name: coreName, source: options.core, package: coreName }] : options.core ?? [];
    // Without a manifest, the root module's package is the name it is compiled under (lumo.typ, 패키지).
    return linkLumo([{ name, source, package: name }, ...core], name, options);
  }
  return finishLmir(parseLmir(source), options.queries);
};

export { withTestMain } from "#src/test-main.ts";
export { reported } from "#src/module-error.ts";
