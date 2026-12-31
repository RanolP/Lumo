import { reported, toLtir, withTestMain } from "#src/compile.ts";
import type { Queries } from "#src/query.ts";
import type { Request } from "#src/invocation.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import path from "node:path";
import { readCoreModules } from "#src/core-files.ts";
import { readFile } from "node:fs/promises";

/**
 * Checks a request's file, linked with core and std, and lowers it.
 * @param {Request} request The command and its file.
 * @param {Queries} queries What handles the compiler's queries. Core and std are compiled once for all the programs one
 * Caller hands the same handler for.
 * @returns {Promise<TypedProgram>} The checked LTIR program; an error names its module and line.
 */
const compiled = async (request: Request, queries: Queries): Promise<TypedProgram> => {
  const written = await readFile(path.resolve(request.file), "utf8");
  const source = request.command === "test" && request.dialect === "lumo" ? withTestMain(written) : written;
  const moduleName = request.root ?? path.basename(request.file, path.extname(request.file));
  const core = await readCoreModules();
  try {
    return toLtir(source, request.dialect, { moduleName, core, queries });
  } catch (error) {
    throw new Error(reported(error, moduleName), { cause: error });
  }
};

export { compiled };
