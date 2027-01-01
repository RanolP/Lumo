import type { Emitted, TargetOptions } from "#src/liblumoc/types.ts";
import type { Ltir } from "#src/liblumoc/ltir.ts";
import { diagnosed } from "#src/liblumoc/diagnosed.ts";
import { emitArtifacts } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";

const codeOf = ({ program, root }: Ltir, target: TargetOptions): Pick<Emitted, "code" | "declarations"> => {
  if (target.backend === "c") { return { code: emitC(program, { ...target, root }) }; }
  const { module, ...rest } = emitArtifacts(program, { ...target, root });
  return { code: module, ...rest };
};

/**
 * A target's code for a program. One LTIR serves every target, and what a target cannot express is a diagnostic.
 * @param {Ltir} ltir - The program, as build gives it.
 * @param {TargetOptions} target - The backend and its options.
 * @returns {Emitted} The code, with the .d.ts of a JavaScript module when the mode asks for one.
 */
export const emit = (ltir: Ltir, target: TargetOptions): Emitted => {
  const { diagnostics, value } = diagnosed(new Map(), "", () => codeOf(ltir, target));
  return { diagnostics, code: undefined, ...value };
};
