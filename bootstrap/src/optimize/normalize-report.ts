import type { AppliedId } from "#src/egraph/egraph.ts";
import type { Rule } from "#src/optimize/rules/graph.ts";

// A rule with its name; one that grows the term, inlining, stops once the function's nodes pass the limit.
interface NormalRule { readonly name: string; readonly rule: Rule; readonly grows?: boolean }

// What a normalization did: how often each rule applied and how long its attempts took, the nodes the graph ended
// With and whether the limit stopped a rule that grows the term.
interface NormalizeReport {
  readonly rules: readonly { readonly name: string; readonly applied: number; readonly ms: number }[];
  readonly nodeCount: number;
  readonly exhausted: boolean;
}

// The counts a normalization keeps for its report.
class Tally {
  readonly #counts: { readonly name: string; applied: number; ms: number }[];
  #exhausted = false;

  // The counts of the rules by their names; betaLet's substitutions count under its name too.
  public constructor(names: readonly string[]) { this.#counts = [...new Set(["betaLet", ...names])].map((name) => ({ name, applied: 0, ms: 0 })); }

  // What the rule gives, timed, and counted when it gives something.
  public tried(name: string, attempt: () => AppliedId | undefined): AppliedId | undefined {
    const started = performance.now();
    const target = attempt();
    const counts = this.#counts.find((entry: Readonly<{ readonly name: string }>) => entry.name === name);
    if (counts !== undefined) {
      counts.ms += performance.now() - started;
      if (target !== undefined) { counts.applied += 1; }
    }
    return target;
  }

  public exhaust(): void { this.#exhausted = true; }

  public report(nodeCount: number): NormalizeReport { return { rules: this.#counts.map((counts: NormalizeReport["rules"][number]) => ({ ...counts })), nodeCount, exhausted: this.#exhausted }; }
}

export { Tally };
export type { NormalRule, NormalizeReport };
