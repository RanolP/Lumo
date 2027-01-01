import type { Pattern, Stmt } from "#src/lipir/syntax.ts";
import { exprWith, exprsWith, keepName, keepType } from "#src/lipir/rewrite.ts";
import { isCall, isVariable, takenBy } from "#src/lipir/counts.ts";
import { leaves, patternsOf, stmtParts, usesOf } from "#src/lipir/names.ts";
import type { CallExpr } from "#src/lipir/counts.ts";
import type { Rewrite } from "#src/lipir/rewrite.ts";

// One reference of a variable, spared (lipir.typ 읽기만 하는 값): from the place that has it on, every path gives it up
// Where the value is only read, so the paths do without it. A drop goes; a value taken apart is read where it is, and
// Its parts are counted there instead.

// What the paths through a block did with the reference: they gave it up, they hold it still, along with `more` counted
// After it, or none of them comes out of the block.
type End = "gone" | "left" | { readonly more: number };
interface Spared { readonly stmts: readonly Stmt[]; readonly end: End }

interface Subject {
  readonly name: string;
  // The variables whose value holds this one's, which must not give it up before the reference is.
  readonly holders: readonly string[];
  // Whether the value outlives the function's frame, so a tail call may read it.
  readonly outlives: boolean;
  // The counts a pattern's binds need when the value keeps the parts, or none where a bind is not the part itself.
  readonly counts: (pattern: Pattern) => readonly Stmt[] | undefined;
  // The operands a call's callee only reads, by position.
  readonly reads: (call: CallExpr) => readonly number[];
}

const isSameEnd = (left: End, right: End): boolean => left === right || typeof left === "object" && typeof right === "object" && left.more === right.more;
// The one end all paths that go on have, if they have one.
const agree = (ends: readonly End[]): End | undefined => {
  const going = ends.filter((end) => end !== "left");
  const first = going.at(0) ?? "left";
  return going.every((end) => isSameEnd(end, first)) ? first : undefined;
};

const mentions = (stmt: Stmt, names: readonly string[]): boolean => {
  const { exprs, blocks } = stmtParts(stmt);
  return exprs.some((expr) => names.some((name) => usesOf(expr).has(name))) || blocks.some((block) => block.some((inner) => mentions(inner, names)));
};

// What the calls of a statement owe, with one reference of `name` less.
const owingLess = (stmt: Stmt, name: string): Stmt => {
  const less = (owed: readonly string[]): readonly string[] => owed.toSpliced(owed.indexOf(name), owed.includes(name) ? 1 : 0);
  const to: Rewrite = {
    name: keepName, type: keepType,
    expr: (expr) => {
      const made = exprWith(expr, to);
      return isCall(made) && made.owed !== undefined ? { ...made, owed: less(made.owed) } : made;
    },
  };
  const made = exprsWith(stmt, to.expr);
  return made.kind === "catch" && made.owed !== undefined ? { ...made, owed: less(made.owed) } : made;
};

class Path {
  private readonly subject: Subject;
  // The ends of the loops the path is inside of: what each break left.
  private readonly loops = new Map<string, End[]>();

  public constructor(subject: Subject) {
    this.subject = subject;
  }

  public block(stmts: readonly Stmt[], more: number): Spared | undefined {
    const made: Stmt[] = [];
    let held = more;
    for (const [index, stmt] of stmts.entries()) {
      const next = this.stmt(stmt, held);
      made.push(...next?.stmts ?? []);
      if (typeof next?.end !== "object") {return next === undefined ? undefined : this.ended(next.end, made, stmts.slice(index + 1));}
      held = next.end.more;
    }
    return { stmts: made, end: { more: held } };
  }

  // A block whose statements after the last one made are the same with the reference or without.
  private ended(end: End, made: readonly Stmt[], rest: readonly Stmt[]): Spared | undefined {
    const stmts = [...made, ...rest];
    return end === "left" || rest.every((stmt) => this.follows(stmt)) ? { stmts, end: leaves(stmts) ? "left" : end } : undefined;
  }

  // Notes what the breaks of a statement leave once the reference is gone. A path back to the start of a loop would need
  // It again, so there is none.
  private follows(stmt: Stmt): boolean {
    const ends = stmt.kind === "break" || stmt.kind === "continue" ? this.loops.get(stmt.label) : undefined;
    if (stmt.kind === "break") {ends?.push("gone");}
    return (stmt.kind !== "continue" || ends === undefined) && stmtParts(stmt).blocks.every((block) => block.every((inner) => this.follows(inner)));
  }

  private stmt(stmt: Stmt, more: number): Spared | undefined {
    const { name, holders } = this.subject;
    if (holders.some((holder) => takenBy(stmt, holder) > 0) || stmt.kind === "assign" && [name, ...holders].includes(stmt.name)) {return undefined;}
    if (stmt.kind === "dup" && isVariable(stmt.value, name)) {return { stmts: [stmt], end: { more: more + 1 } };}
    const count = takenBy(stmt, name);
    if (count > more) {return count === 1 && this.follows(stmt) ? this.given(stmt) : undefined;}
    return this.nested(owingLess(stmt, name), more - count);
  }

  // The statement that gave the reference up, reading the value instead.
  private given(stmt: Stmt): Spared | undefined {
    if (stmt.kind === "drop") {return { stmts: [], end: "gone" };}
    if (stmt.kind === "tailcall") {return this.handed(stmt);}
    return (stmt.kind === "parts" || stmt.kind === "switch") && isVariable(stmt.value, this.subject.name) ? this.apart(stmt) : undefined;
  }

  private apart(stmt: Extract<Stmt, { readonly kind: "parts" | "switch" }>): Spared | undefined {
    const counted = patternsOf(stmt).map((pattern) => this.subject.counts(pattern));
    if (counted.includes(undefined)) {return undefined;}
    if (stmt.kind === "parts") {return { stmts: [{ ...stmt, reads: true }, ...counted.flatMap((counts) => counts ?? [])], end: "gone" };}
    const cases = stmt.cases.map(({ pattern, body }, at) => ({ pattern, body: [...counted[at] ?? [], ...body] }));
    return { stmts: [{ ...stmt, reads: true, cases }], end: "gone" };
  }

  // A tail call reads a value that outlives the function's frame.
  private handed(stmt: Extract<Stmt, { readonly kind: "tailcall" }>): Spared | undefined {
    const { name, outlives, reads } = this.subject;
    const position = stmt.value.arguments.findIndex((argument) => isVariable(argument, name));
    if (!outlives || !reads(stmt.value).includes(position)) {return undefined;}
    return { stmts: [{ ...stmt, value: { ...stmt.value, read: [...stmt.value.read ?? [], position] } }], end: "gone" };
  }

  // A statement that leaves the reference held, and the blocks nested in it. An abort may leave a catch's body from
  // Either side of a place that gives the reference up, so a catch that names the value needs it.
  private nested(stmt: Stmt, more: number): Spared | undefined {
    if (stmt.kind === "switch") {return this.branched(stmt, more);}
    if (stmt.kind === "loop") {return this.loop(stmt, more);}
    if (stmt.kind === "break" || stmt.kind === "continue") {return this.jump(stmt, more);}
    const needs = ["return", "abort", "tailcall"].includes(stmt.kind) || stmt.kind === "catch" && mentions(stmt, [this.subject.name, ...this.subject.holders]);
    return needs ? undefined : { stmts: [stmt], end: { more } };
  }

  private branched(stmt: Extract<Stmt, { readonly kind: "switch" }>, more: number): Spared | undefined {
    const bodies = stmt.cases.map(({ body }) => this.block(body, more));
    const end = bodies.every((each) => each !== undefined) ? agree(bodies.map((each) => each.end)) : undefined;
    return end === undefined ? undefined : { stmts: [{ ...stmt, cases: stmt.cases.map(({ pattern }, index) => ({ pattern, body: bodies[index]?.stmts ?? [] })) }], end };
  }

  private jump(stmt: Extract<Stmt, { readonly kind: "break" | "continue" }>, more: number): Spared | undefined {
    const ends = this.loops.get(stmt.label);
    if (ends === undefined || stmt.kind === "continue" && agree([...ends.slice(0, 1), { more }]) === undefined) {return undefined;}
    if (stmt.kind === "break") {ends.push({ more });}
    return { stmts: [stmt], end: "left" };
  }

  // The first end of a loop is what it starts with, and every path back to its start must hold the same.
  private loop(stmt: Extract<Stmt, { readonly kind: "loop" }>, more: number): Spared | undefined {
    const ends: End[] = [{ more }];
    this.loops.set(stmt.label, ends);
    const body = this.block(stmt.body, more);
    this.loops.delete(stmt.label);
    if (body === undefined || agree([{ more }, body.end]) === undefined) {return undefined;}
    const end = agree(ends.slice(1));
    return end === undefined ? undefined : { stmts: [{ ...stmt, body: body.stmts }], end };
  }
}

/**
 * The statements with one reference of a variable, held where they start, spared on every path.
 * @param {readonly Stmt[]} stmts The statements.
 * @param {Subject} subject The variable.
 * @returns {readonly Stmt[] | undefined} The statements, or undefined where some path needs the reference.
 */
const spare = (stmts: readonly Stmt[], subject: Subject): readonly Stmt[] | undefined => {
  const spared = new Path(subject).block(stmts, 0);
  return typeof spared?.end === "object" ? undefined : spared?.stmts;
};

export { spare };
export type { Subject };
