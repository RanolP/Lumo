// A match with or-patterns or guards is lowered through its decision matrix with each leaf first a placeholder that names
// The row it takes. Once the matrix is built, an arm that more than one leaf takes becomes a join point of its block, whose
// Parameters are the names its patterns bind, and each of those leaves jumps to it; an arm that one leaf takes is lowered
// At that leaf. A body is so lowered once, however many alternatives and guard failures reach it (lumo.typ, match).
import type { Binding, Expression, MatchArm } from "#src/lumo/typing/elaborated.ts";
import type { Comput, Type, WithJoin } from "#src/syntax.ts";
import type { MatchRow, MatchSubject } from "#src/lumo/lowering/tuple-matching.ts";
import { fail } from "#src/diagnostic.ts";
import { mapComputChildren } from "#src/scope/traverse.ts";
import { patternBindings } from "#src/lumo/typing/elaborated.ts";

interface Leaf { readonly row: MatchRow; readonly subjects: readonly MatchSubject[] }
// What sharing arms takes from the lowering around it.
interface ArmLowering {
  readonly fresh: (name: string) => string;
  // A fresh join name, which LTIR prints as written.
  readonly label: (name: string) => string;
  // The subject each name a decided row binds is bound to.
  readonly bound: (row: MatchRow, subjects: readonly MatchSubject[]) => readonly (readonly [Binding, MatchSubject])[];
  // A decided row's body, lowered at its leaf.
  readonly inline: (row: MatchRow, subjects: readonly MatchSubject[]) => Comput;
  // An arm's body, lowered once with each name its patterns bind held by a join parameter.
  readonly joined: (arm: MatchArm, parameters: readonly (readonly [Binding, string, MatchSubject])[]) => Comput;
  readonly parameterType: (binding: Binding, subject: MatchSubject) => Type;
}

// A body no larger than the jump that would reach it: an integer, (), a local's name or a variant without fields. Each leaf
// That takes its arm returns it in place.
const small = (body: Expression): boolean =>
  body.kind === "integer" || body.kind === "float" || body.kind === "unit" || (body.kind === "reference" && body.binding.kind !== "function") || (body.kind === "variant" && body.fields.length === 0);

const SharedArms = class {
  private readonly leaves = new Map<string, Leaf>();
  private readonly lowering: ArmLowering;
  public constructor(lowering: ArmLowering) { this.lowering = lowering; }
  public placeholder(row: MatchRow, subjects: readonly MatchSubject[]): Comput {
    const name = this.lowering.fresh("leaf");
    this.leaves.set(name, { row, subjects });
    return { kind: "jump", loc: row.loc, name, arguments: [] };
  }
  public finish(tree: Comput, arms: readonly MatchArm[]): Comput {
    const taken = [...this.leaves.values()];
    const shared = new Set(taken.filter((leaf, index) => taken.findIndex((other) => other.row.arm === leaf.row.arm) !== index && !small(arms[leaf.row.arm].body)).map((leaf) => leaf.row.arm));
    // Each shared arm's join is built from the first leaf that takes it: every leaf binds the same names at the same types.
    const joins = new Map([...shared].map((arm): [number, WithJoin] => [arm, this.join(arms[arm], taken.find((leaf) => leaf.row.arm === arm) ?? fail(arms[arm].loc, "internal error: a shared arm has no leaf"))]));
    const replacements = new Map([...this.leaves].map(([name, leaf]: readonly [string, Leaf]): [string, Comput] => {
      const join = joins.get(leaf.row.arm);
      return [name, join === undefined ? this.lowering.inline(leaf.row, leaf.subjects) : this.jump(leaf, { arm: arms[leaf.row.arm], join })];
    }));
    const replaced = SharedArms.replace(tree, replacements);
    return joins.size === 0 ? replaced : { kind: "with", loc: tree.loc, entries: [...joins.values()], body: replaced };
  }
  // A leaf of an arm more than one leaf takes jumps to the arm's join with the subjects its names are bound to.
  private jump(leaf: Leaf, { arm, join }: { readonly arm: MatchArm; readonly join: WithJoin }): Comput {
    const subjects = new Map(this.lowering.bound(leaf.row, leaf.subjects));
    return { kind: "jump", loc: leaf.row.loc, name: join.name, arguments: patternBindings(arm.patterns[0]).map((binding) => subjects.get(binding)?.value ?? fail(leaf.row.loc, `internal error: ${binding.name} is not bound at a leaf of its arm`)) };
  }
  // The join of an arm, whose parameters are the names its patterns bind.
  private join(arm: MatchArm, leaf: Leaf): WithJoin {
    const subjects = new Map(this.lowering.bound(leaf.row, leaf.subjects));
    const parameters = patternBindings(arm.patterns[0]).map((binding): readonly [Binding, string, MatchSubject] => [binding, this.lowering.fresh(binding.name), subjects.get(binding) ?? fail(leaf.row.loc, `internal error: ${binding.name} is not bound at a leaf of its arm`)]);
    return { kind: "joinEntry", loc: arm.loc, name: this.lowering.label("arm"), parameters: parameters.map(([binding, name, subject]) => ({ loc: binding.loc, name, type: this.lowering.parameterType(binding, subject) })), joinBody: this.lowering.joined(arm, parameters) };
  }
  private static replace(node: Comput, replacements: Readonly<ReadonlyMap<string, Comput>>): Comput {
    if (node.kind === "jump") { return replacements.get(node.name) ?? node; }
    return mapComputChildren(node, { value: ({ node: value }) => value, comput: ({ node: child }) => SharedArms.replace(child, replacements) });
  }
};

// The tails of a lowered body that are not a return of a value: a let's body, a match's cases, and the body and joins of a
// With of shared arms; a jump's result is its join's. Undefined when the body is a value or another computation.
const pinTails = (body: Comput, pin: (tail: Comput) => Comput): Comput | undefined => {
  if (body.kind === "let") { return { ...body, body: pin(body.body) }; }
  if (body.kind === "match") { return { ...body, cases: body.cases.map((arm) => ({ ...arm, body: pin(arm.body) })) }; }
  if (body.kind === "jump") { return body; }
  return body.kind === "with" && body.entries.every((entry) => entry.kind === "joinEntry") ? { ...body, entries: body.entries.map((entry) => ({ ...entry, joinBody: pin(entry.joinBody) })), body: pin(body.body) } : undefined;
};

export { SharedArms, pinTails };
export { MatchMatrix, needsDecision, testsInteger, tuplePattern, unroll } from "#src/lumo/lowering/tuple-matching.ts";
export type { GuardBranches, MatchRow, MatchSubject } from "#src/lumo/lowering/tuple-matching.ts";
