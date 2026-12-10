import type { Program } from "#src/lipir/syntax.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { check } from "#src/lipir/check.ts";
import { project } from "#src/lipir/project.ts";
import { reuse } from "#src/lipir/reuse.ts";

/**
 * The LIPIR a backend emits from: the program's projection, with the cells it gives up reused, checked.
 * @param {TypedProgram} program The checked LTIR program, after its self tail calls became joins.
 * @returns {Program} The checked LIPIR program.
 */
export const toLipir = (program: TypedProgram): Program => check(reuse(project(program)));
