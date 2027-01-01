// Liblumoc, the compiler as a library: the one way in for the command line, vesta, the editor tools and the tests.
//
// Each entry is a function from values to values. A program is a value, the text of its files among it, so nothing is
// Opened, watched or remembered here; what is wrong with a program is part of the result; and an error thrown is a mistake
// In code, never in the program: the compiler's own, an InternalError or another error, or the caller's, a MisuseError. The one
// Thing a call reaches outside its arguments is `queries`, the handler the caller gives (tooling.typ, 질의와 효과). It decides
// What is reused, where it is kept and for how long, and when a call stops.
export { CancelledError, cancellable } from "#src/liblumoc/cancellable.ts";
export { MisuseError } from "#src/liblumoc/misuse-error.ts";
export { build } from "#src/liblumoc/build.ts";
export { check } from "#src/liblumoc/check.ts";
export { computing, remembering } from "#src/query.ts";
export { coreName, globalName } from "#src/link.ts";
export { emit } from "#src/liblumoc/emit.ts";
export { importsOf } from "#src/liblumoc/imports.ts";
export { externCapabilities, ltirInterface, print } from "#src/liblumoc/ltir.ts";
export { show } from "#src/liblumoc/diagnosed.ts";
export { withTests } from "#src/liblumoc/tests.ts";
export type { Ltir } from "#src/liblumoc/ltir.ts";
export type * from "#src/liblumoc/types.ts";
export type { Place, SourceFile } from "#src/liblumoc/module-text.ts";
export type { Answer, Queries, Query, Question } from "#src/query.ts";
