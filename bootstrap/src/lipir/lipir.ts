import type { Program, TypeDeclaration } from "#src/lipir/syntax.ts";
import type { Platform } from "#src/lipir/link.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { check } from "#src/lipir/check.ts";
import { leaveUncounted } from "#src/lipir/uncounted.ts";
import { link } from "#src/lipir/link.ts";
import { project } from "#src/lipir/project.ts";
import { reuse } from "#src/lipir/reuse.ts";
import { settleAborts } from "#src/lipir/aborts.ts";
import { unify } from "#src/lipir/unify.ts";

// What a target knows of the program it links: the functions its host calls, and what the platform gives them.
// `actuals` declares the types the target gives (types/target-types.ts) as it lays them out.
// `counts` says what the target keeps of a dup and a drop: "references" counts both, and "holders" notes only a dup.
interface Linking { readonly exported: readonly string[]; readonly platform: Platform; readonly actuals?: readonly TypeDeclaration[]; readonly counts?: "references" | "holders" }

/**
 * The LIPIR of a program before it is linked: its projection, with the cells it gives up reused, checked.
 * @param {TypedProgram} program The checked LTIR program, after its self tail calls became joins.
 * @returns {Program} The checked LIPIR program.
 */
const toLipir = (program: TypedProgram): Program => check(reuse(project(program)));

/**
 * The LIPIR a backend emits from: the functions the host reaches, linked statically (lipir.typ 정적 연결), with the cells
 * they give up reused, checked. Functions with the same code become one before linking, so that it copies each once, and
 * after it, where copies made for different caps came out the same.
 * @param {TypedProgram} program The checked LTIR program, after its self tail calls became joins.
 * @param {Linking} linking What the target knows of it.
 * @returns {Program} The checked LIPIR program.
 */
const toLinked = (program: TypedProgram, { exported, platform, counts, actuals }: Linking): Program => {
  const projected = unify(project(program, actuals));
  const declared = exported.filter((name) => projected.exports.has(name));
  const linked = settleAborts(link(projected, declared, platform));
  const unified = unify(linked);
  return check(reuse(counts === undefined ? unified : leaveUncounted(unified, { drops: counts === "references" })));
};

export { toLinked, toLipir };
export type { Linking };
