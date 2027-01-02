import type { AppliedId } from "#src/egraph/egraph.ts";
import type { Rule } from "#src/optimize/rules/graph.ts";

// A rule with its name; one that grows the term, inlining, stops once the function's nodes pass the limit.
interface NormalRule { readonly name: string; readonly rule: Rule; readonly grows?: boolean }

// What a normalization did: how long it took, how often each rule applied and how long its attempts took apart from
// What their targets normalize to, the nodes the graph ended with and whether the limit stopped a rule that grows the
// Term. A substitution is no attempt of its own: its time is the body's normalization.
interface NormalizeReport {
  readonly ms: number;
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

  // A let whose body took its value.
  public substituted(): void {
    const counts = this.#counts.find((entry: Readonly<{ readonly name: string }>) => entry.name === "betaLet");
    if (counts !== undefined) { counts.applied += 1; }
  }

  public exhaust(): void { this.#exhausted = true; }

  public report({ ms, nodeCount }: { readonly ms: number; readonly nodeCount: number }): NormalizeReport { return { ms, rules: this.#counts.map((counts: NormalizeReport["rules"][number]) => ({ ...counts })), nodeCount, exhausted: this.#exhausted }; }
}

export { Tally };
export type { NormalRule, NormalizeReport };
