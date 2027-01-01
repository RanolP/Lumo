// What runs an emitted JavaScript program in this process, as `lumo run` and `vesta run` do.
export { endFiles, io, say, trapped } from "#runtime/io.ts";
export { exactCommand, exactWords } from "#runtime/exact-words.ts";
export { importEmitted } from "#src/target/emitted-module.ts";
export { reporterCapability } from "#src/interface.ts";
export { reporterRuntime } from "#runtime/reporter.ts";
export { representsAsNumber } from "#src/types/integers.ts";
export type { Ending } from "#src/target/main-result.ts";
