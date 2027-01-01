import type { Linking } from "#src/lipir/lipir.ts";
import type { Program } from "#src/lipir/syntax.ts";
import type { Requested } from "#src/target/javascript-api.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { exportedDeclarations } from "#src/target/javascript-api.ts";
import { jsActuals } from "#src/target/javascript-actuals.ts";
import { runtimeSetup } from "#src/target/javascript-runtime.ts";
import { toLinked } from "#src/lipir/lipir.ts";

/**
 * The program of a module, linked (lipir.typ 정적 연결). Its host calls the functions it exports, and the caps that are the
 * same however often it does are the ones the module's own runtime gives and the ones packages implement.
 * @param {TypedProgram} program The checked LTIR program.
 * @param {Requested} requested The module's root, its entry, the width of usize and the caps packages give main.
 * @returns {Program} The linked program.
 */
const linked = (program: TypedProgram, { root, entry, pointerWidth, hostCaps }: Readonly<Requested>): Program => {
  const exported = root === undefined || hostCaps.length > 0 ? undefined : exportedDeclarations(program, root, entry);
  const runtime = runtimeSetup(program, { main: entry, exported: (exported ?? []).map(({ declaration }) => declaration), pointerWidth });
  const every = hostCaps.length > 0 ? [] : program.declarations.flatMap((declaration) => declaration.kind === "functionDeclaration" && declaration.name !== entry ? [declaration.name] : []);
  const linking: Linking = {
    actuals: jsActuals,
    exported: [entry, ...exported === undefined ? every : exported.map(({ declaration }) => declaration.name)],
    platform: ({ key }) => runtime?.keys.has(key) === true || hostCaps.some((cap) => cap.key === key),
  };
  return toLinked(program, linking);
};

export { linked };
