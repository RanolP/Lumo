// A lint rule (tooling.typ, lumo-lint): a syntax rule reads the file's tree; a typed rule also reads the elaborated module
// The file is part of, and runs only when that module checked.
import type { ElaboratedModule } from "lumo-bootstrap/src/lumo/typing/elaborated.ts";
import type { ModuleText } from "#lint/module-text.ts";
import type { Range } from "#lint/text.ts";
import type { Syntax } from "#lint/syntax.ts";

interface Typed { readonly module: Readonly<ElaboratedModule>; readonly text: Readonly<ModuleText> }
interface RuleContext { readonly path: string; readonly syntax: Readonly<Syntax>; readonly typed: Typed | undefined }
interface Finding { readonly range: Range; readonly message: string }

interface Rule {
  readonly name: string;
  readonly kind: "syntax" | "typed";
  readonly check: (context: Readonly<RuleContext>) => readonly Finding[];
}

export type { Finding, Rule, RuleContext, Typed };
