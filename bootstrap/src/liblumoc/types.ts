// What liblumoc takes and gives.
import type { CPointerWidth, PointerWidth } from "#src/types/integers.ts";
import type { ModuleText, Place, SourceFile } from "#src/liblumoc/module-text.ts";
import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import type { Ending } from "#src/target/main-result.ts";
import type { HostCap } from "#src/target/javascript-types.ts";
import type { IntegerOptions } from "#src/lumo/config.ts";
import type { Mode } from "#src/target/javascript.ts";
import type { Queries } from "#src/query.ts";
import type { TypedProgram } from "#src/typing/typed.ts";

// A module: its files in the order they are joined, the package that owns it, and what its import paths' first segments
// Stand for when that is not themselves.
interface Module { readonly name: string; readonly package: string; readonly files: readonly SourceFile[]; readonly scope?: Readonly<Record<string, string>> }
// A Lumo program: every module it may link, core among them, and the one it starts at.
interface Program { readonly root: string; readonly modules: readonly Module[] }
// One file of an intermediate language; root is the Lumo module whose main it starts at, when it was built from one.
interface TextProgram { readonly dialect: "lmir" | "ltir"; readonly file: SourceFile; readonly root?: string | undefined }
type Input = Program | TextProgram;

interface Options extends IntegerOptions { readonly queries: Queries }

// Something to tell a program's author, at a place in one of the files given, or about the program as a whole.
interface Diagnostic { readonly severity: "error" | "info" | "warning"; readonly message: string; readonly at?: Place; readonly code?: string }

// A module a check met: its key, which names everything its types depend on, so that what a tool derives from them can be
// A query of the tool's; its text; and its tree with types, made when first asked for.
interface CheckedModule { readonly name: string; readonly key: string; readonly text: Readonly<ModuleText>; readonly elaborated: () => ElaboratedModule }
interface Checked { readonly diagnostics: readonly Diagnostic[]; readonly modules: Readonly<ReadonlyMap<string, CheckedModule>> }

interface Ltir { readonly program: TypedProgram; readonly root: string | undefined }
// Ltir is undefined exactly when a diagnostic is an error.
interface Built { readonly diagnostics: readonly Diagnostic[]; readonly ltir: Ltir | undefined }

type TargetOptions = { readonly ending?: Ending | undefined } & (
  | { readonly backend: "c"; readonly pointerWidth?: CPointerWidth }
  | { readonly backend: "js"; readonly pointerWidth?: PointerWidth; readonly mode?: Mode; readonly hostCaps?: readonly HostCap[] });
interface Emitted { readonly diagnostics: readonly Diagnostic[]; readonly code: string | undefined; readonly declarations?: string }

export type { Built, Checked, CheckedModule, Diagnostic, Emitted, Input, Ltir, Module, Options, Program, TargetOptions, TextProgram };
