// The optimizer's e-graph runs as egglog reports them: per rule, the matches it was applied at, the targets it gave, the
// Unions that changed the graph and its applier's time; the runner's search and rebuild time; and the functions whose
// Runs took longest. Run from bootstrap/: node ../.claude/skills/optimization_pass/scripts/egraph-report.ts [--top n] <file.lumo...>
import path from "node:path";
import type { OptimizationReport } from "../../../../bootstrap/src/query.ts";

const args = process.argv.slice(2);
const topAt = args.indexOf("--top");
const top = topAt === -1 ? 10 : Number(args[topAt + 1]);
const files = args.filter((_arg, index) => topAt === -1 || (index !== topAt && index !== topAt + 1));
if (files.length === 0) {
  process.stderr.write("usage: egraph-report.ts [--top n] <file.lumo...>   (from bootstrap/)\n");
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
const count = (value: number): string => String(value).padStart(8);
const runMs = ({ run }: OptimizationReport): number => run.searchMs + run.rebuildMs + run.rules.reduce((sum, rule) => sum + rule.applyMs, 0);

for (const pass of ["always", "rules"] as const) {
  const runs = reports.filter((report) => report.pass === pass);
  if (runs.length === 0) { continue; }
  const rules = new Map<string, { matches: number; targets: number; unions: number; applyMs: number }>();
  for (const { run } of runs) {
    for (const rule of run.rules) {
      const sum = rules.get(rule.name) ?? { matches: 0, targets: 0, unions: 0, applyMs: 0 };
      rules.set(rule.name, { matches: sum.matches + rule.matches, targets: sum.targets + rule.targets, unions: sum.unions + rule.unions, applyMs: sum.applyMs + rule.applyMs });
    }
  }
  const search = runs.reduce((sum, { run }) => sum + run.searchMs, 0);
  const rebuild = runs.reduce((sum, { run }) => sum + run.rebuildMs, 0);
  const apply = [...rules.values()].reduce((sum, rule) => sum + rule.applyMs, 0);
  const stops = Object.entries(Object.groupBy(runs, ({ run }) => run.stopReason)).map(([reason, group]) => `${reason} ${group?.length ?? 0}`).join(", ");
  console.log(`\n== ${pass}: ${runs.length} runs (${stops}), ${runs.reduce((sum, { run }) => sum + run.iterations, 0)} iterations`);
  console.log(`   search ${search.toFixed(1)} ms, apply ${apply.toFixed(1)} ms, rebuild ${rebuild.toFixed(1)} ms`);
  console.log(`${"rule".padEnd(20)} ${"matches".padStart(8)} ${"targets".padStart(8)} ${"unions".padStart(8)} ${"apply ms".padStart(9)} ${"ms/union".padStart(9)}`);
  for (const [name, rule] of [...rules].toSorted((left, right) => right[1].applyMs - left[1].applyMs)) {
    console.log(`${name.padEnd(20)} ${count(rule.matches)} ${count(rule.targets)} ${count(rule.unions)} ${ms(rule.applyMs)} ${rule.unions === 0 ? "        -" : ms(rule.applyMs / rule.unions)}`);
  }
  console.log(`slowest functions:`);
  for (const report of runs.toSorted((left, right) => runMs(right) - runMs(left)).slice(0, top)) {
    console.log(`${ms(runMs(report))} ms  ${report.function} (${report.run.stopReason}, ${report.run.iterations} iterations, ${report.run.nodeCount} nodes)`);
  }
}
