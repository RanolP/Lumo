import { writeSync } from "node:fs";

// Std.test's TestReporter, which lumo test gives main (lumo.typ, std.test): each operation writes its line of the report to
// Standard output, after what the program's Files hold, and returns ().
interface ReporterHandler {
  readonly start: (capabilities: unknown, name: string) => [];
  readonly failure: (capabilities: unknown, message: string) => [];
  readonly compared: (capabilities: unknown, expected: string, actual: string) => [];
  readonly note: (capabilities: unknown, key: string, value: string) => [];
  readonly skip: (capabilities: unknown, reason: string) => [];
  readonly finish: (capabilities: unknown) => [];
}
// What the runtime does with the report when main returns or traps: summary writes the counts and gives the exit code.
interface ReporterSummary { readonly crashed: () => void; readonly summary: () => number }

const standardOutput = 1;

// The test running and what it reported, and the counts of finished tests.
const Report = class {
  public running = false;
  public failed = false;
  public skipped = false;
  public readonly counts = { passed: 0, failed: 0, skipped: 0 };
  // The result finish writes, which it counts.
  public outcome(): "ok" | "FAILED" | "skipped" {
    this.running = false;
    if (this.failed) { this.counts.failed += 1; return "FAILED"; }
    if (this.skipped) { this.counts.skipped += 1; return "skipped"; }
    this.counts.passed += 1;
    return "ok";
  }
};

const reporterRuntime = (flush: () => void): ReporterHandler & ReporterSummary => {
  const report = new Report();
  const line = (text: string): [] => { flush(); writeSync(standardOutput, `${text}\n`); return []; };
  return {
    start: (_capabilities: unknown, name: string): [] => { Object.assign(report, { running: true, failed: false, skipped: false }); return line(`test ${name}`); },
    failure: (_capabilities: unknown, message: string): [] => { report.failed = true; return line(`  failed: ${message}`); },
    compared: (_capabilities: unknown, expected: string, actual: string): [] => line(`    expected: ${expected}\n    actual: ${actual}`),
    note: (_capabilities: unknown, key: string, value: string): [] => line(`  ${key}: ${value}`),
    skip: (_capabilities: unknown, reason: string): [] => { report.skipped = true; return line(`  skipped: ${reason}`); },
    finish: (): [] => line(`  ${report.outcome()}`),
    crashed: (): void => { if (report.running) { line("  crashed"); } },
    summary: (): number => {
      const { passed, failed, skipped } = report.counts;
      line(`${passed} passed, ${failed} failed, ${skipped} skipped`);
      return failed === 0 ? 0 : 1;
    },
  };
};

export { type ReporterHandler, reporterRuntime };
