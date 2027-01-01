// What the compiler, the parser and the lint rules report, in one shape: a range of one file (tooling.typ, 진단).
import type { Range } from "liblumoc/syntax";

type Severity = "error" | "warning" | "info";

interface Diagnostic {
  readonly path: string;
  readonly range: Range;
  readonly severity: Severity;
  readonly message: string;
  // Lumo for the parser and the compiler, lumo-lint for a rule, whose name is code.
  readonly source: "lumo" | "lumo-lint";
  readonly code?: string;
}

export type { Diagnostic, Severity };
