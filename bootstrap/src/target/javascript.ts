import type { HostCap, Mode } from "#src/target/javascript-types.ts";
import { Emitter } from "#src/target/javascript-emitter.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import type { Run } from "#src/target/main-result.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { defaultJavaScriptPointerWidth } from "#src/types/integers.ts";
import { emitDeclarations } from "#src/target/javascript-declarations.ts";
import { entryName } from "#src/link.ts";
import { offeredBy } from "#src/target/javascript-api.ts";
import { planTails } from "#src/target/javascript-tails.ts";
import { returnsCode } from "#src/target/main-result.ts";
import { toLipir } from "#src/lipir/lipir.ts";

type Options = { readonly pointerWidth?: PointerWidth; readonly mode?: Mode; readonly hostCaps?: readonly HostCap[] } & Partial<Run>;
interface Artifacts { readonly module: string; readonly declarations?: string }

// The target fixes the width of usize and isize. Hosts that read main's value directly omit the ending.
const emitArtifacts = (program: TypedProgram, options: Options = {}): Artifacts => {
  const lipir = toLipir(program);
  if (options.ending !== undefined) { returnsCode(lipir, { ending: options.ending, root: options.root }); }
  const { pointerWidth = defaultJavaScriptPointerWidth, mode = "js", hostCaps = [] } = options;
  const entry = entryName(options.root);
  const plan = planTails(lipir);
  const given = offeredBy(program, lipir, { root: options.root, entry, pointerWidth, hostCaps });
  const module = new Emitter(lipir, { pointerWidth, entry, mode, hostCaps, plan }).emit(lipir, given);
  return mode === "js:dts" ? { module, declarations: emitDeclarations(lipir, { entry, pointerWidth, bouncing: plan.bouncing, ...given, hostCaps: new Set(hostCaps.map(({ key }) => key)), written: program, root: options.root }) } : { module };
};

const emit = (program: TypedProgram, options: Options = {}): string => emitArtifacts(program, options).module;

export type { Mode } from "#src/target/javascript-types.ts";
export type { Artifacts };
export { emit, emitArtifacts };
