// What the LMIR normalization did (bootstrap/src/optimize/normalize.ts): per rule how often it applied and how long its
// Attempts took, and the functions whose normalization took longest, for a set of programs.
// Run from bootstrap/: node ../.claude/skills/optimization_pass/scripts/optimize-report.ts [--top n] <file.lumo...>
import path from "node:path";
import type { OptimizationReport } from "../../../../bootstrap/src/query.ts";

const args = process.argv.slice(2);
const topAt = args.indexOf("--top");
const top = topAt === -1 ? 10 : Number(args[topAt + 1]);
const files = args.filter((_arg, index) => topAt === -1 || (index !== topAt && index !== topAt + 1));
if (files.length === 0) {
  process.stderr.write("usage: optimize-report.ts [--top n] <file.lumo...>   (from bootstrap/)\n");
  process.exit(2);
}

const { readInvocation, validate } = await import(path.resolve("src/invocation.ts"));
const { compiled } = await import(path.resolve("src/compiled.ts"));
const { remembering } = await import(path.resolve("src/query.ts"));

const reports: OptimizationReport[] = [];
const queries = { ...remembering(), report: (report: OptimizationReport) => { reports.push(report); } };
for (const file of files) {
  try { await compiled(validate(readInvocation(["node", "src/cli.ts", "run", file])), queries); }
  catch (error) { process.stderr.write(`${file}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}\n`); }
}

const ms = (value: number): string => value.toFixed(1).padStart(9);
const spent = ({ run }: OptimizationReport): number => run.ms;
for (const pass of ["always", "rules"] as const) {
  const runs = reports.filter((report) => report.pass === pass);
  if (runs.length === 0) { continue; }
  const rules = new Map<string, { applied: number; ms: number }>();
  for (const { run } of runs) {
    for (const rule of run.rules) {
      const sum = rules.get(rule.name) ?? { applied: 0, ms: 0 };
      rules.set(rule.name, { applied: sum.applied + rule.applied, ms: sum.ms + rule.ms });
    }
  }
  console.log(`\n== ${pass}: ${runs.length} functions in ${runs.reduce((sum, { run }) => sum + run.ms, 0).toFixed(1)} ms, ${runs.filter(({ run }) => run.exhausted).length} stopped by the node limit`);
  console.log(`${"rule".padEnd(20)} ${"applied".padStart(8)} ${"ms".padStart(9)}`);
  for (const [name, rule] of [...rules].toSorted((left, right) => right[1].ms - left[1].ms)) { console.log(`${name.padEnd(20)} ${String(rule.applied).padStart(8)} ${ms(rule.ms)}`); }
  console.log("slowest functions:");
  for (const report of runs.toSorted((left, right) => spent(right) - spent(left)).slice(0, top)) { console.log(`${ms(spent(report))} ms  ${report.function} (${report.run.nodeCount} nodes${report.run.exhausted ? ", node limit" : ""})`); }
}
