// A lumo-lint diagnostic as LSP has it: its range in lines and UTF-16 characters of the text it was found in.
import type { LineIndex, Position } from "lumo-lint/src/text.ts";
import type { Diagnostic } from "lumo-lint/src/diagnostic.ts";

interface LspDiagnostic {
  readonly range: { readonly start: Position; readonly end: Position };
  readonly severity: number;
  readonly source: string;
  readonly message: string;
  readonly code?: string;
}

const severities: Readonly<Record<Diagnostic["severity"], number>> = { error: 1, warning: 2, info: 3 };

const toLsp = (diagnostic: Readonly<Diagnostic>, lines: Readonly<LineIndex>): LspDiagnostic => ({
  range: { start: lines.position(diagnostic.range.start), end: lines.position(diagnostic.range.end) },
  severity: severities[diagnostic.severity],
  source: diagnostic.source,
  message: diagnostic.message,
  ...diagnostic.code === undefined ? {} : { code: diagnostic.code },
});

export { toLsp };
export type { LspDiagnostic };
