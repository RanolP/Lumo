import type { Expr, LipirFunction, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Place, Placed } from "#src/lipir/assignments.ts";
import { blocksWith, exprWith, keepType, stmtWith } from "#src/lipir/rewrite.ts";
import { exprsIn, leaves } from "#src/lipir/names.ts";
import { plain, variableTypes } from "#src/lipir/counts.ts";
import { Assignments } from "#src/lipir/assignments.ts";
import type { BlockRewrite } from "#src/lipir/rewrite.ts";
import type { Declared } from "#src/lipir/types.ts";
import { isSubtype } from "#src/lipir/subtype.ts";

// A function in the form the passes over dup and drop read (lipir.typ 읽기만 하는 값). A switch with one case takes its
// Value apart for the rest of the block, a variable that only names another one again is that one, and nothing counts a
// Value that holds nothing counted.

const variable = (value: Expr | undefined): string | undefined => value?.kind === "var" ? value.name : undefined;

const flat = (stmts: readonly Stmt[]): readonly Stmt[] => {
  const result: Stmt[] = [];
  for (const stmt of stmts) {
    const only = stmt.kind === "switch" && stmt.cases.length === 1 ? stmt.cases[0] : undefined;
    if (stmt.kind === "switch" && only !== undefined) {result.push({ kind: "parts", value: stmt.value, pattern: only.pattern }, ...flat(only.body));}
    else {result.push(blocksWith(stmt, flat));}
    if (leaves(result)) {return result;}
  }
  return result;
};

class Straightening {
  private readonly declarations: Declared;
  private readonly types: ReadonlyMap<string, Type>;
  private readonly borrowed: ReadonlySet<string>;
  private readonly assignments: Assignments;
  // The variable each variable that only names another stands for.
  private readonly same = new Map<string, string>();

  public constructor(declarations: Readonly<Declared>, item: Readonly<LipirFunction>) {
    this.declarations = declarations;
    this.types = variableTypes(item);
    this.borrowed = new Set([item.evidence, ...item.environment ?? [], ...item.parameters.filter(({ borrowed }) => borrowed === true)].map(({ name }) => name));
    this.assignments = new Assignments(item.body);
    for (const place of this.assignments.declared.values()) {
      const named = this.names(place);
      if (named !== undefined) {this.same.set(place.stmt.name, named);}
    }
  }

  public straightened(body: readonly Stmt[]): readonly Stmt[] {
    const name = (written: string): string => {
      const named = this.same.get(written);
      return named === undefined ? written : name(named);
    };
    const to: BlockRewrite = {
      name, type: keepType, expr: (expr): Expr => exprWith(expr, to),
      block: (stmts): readonly Stmt[] => stmts.filter((stmt) => !(stmt.kind === "let" || stmt.kind === "assign") || !this.same.has(stmt.name)).map((stmt) => stmtWith(stmt, to)).filter((stmt) => !this.idle(stmt)),
    };
    return to.block(body);
  }

  // The variable the only value of a variable is, when neither changes while the other is read.
  private names({ at, loop, block, stmt }: Placed<"let">): string | undefined {
    const all = this.assignments.assigned.get(stmt.name) ?? [];
    const assigned = all.at(0);
    const once = stmt.value === undefined ? all.length === 1 && assigned?.block === block : all.length === 0;
    const named = once ? variable(stmt.value ?? assigned?.stmt.value) : undefined;
    if (named === undefined || this.borrowed.has(named) || !this.settled(named, { at: assigned?.at ?? at, loop, block })) {return undefined;}
    const type = this.types.get(named);
    return type !== undefined && isSubtype(this.declarations, type, stmt.type) && isSubtype(this.declarations, stmt.type, type) ? named : undefined;
  }

  // Whether nothing assigns a variable any more once `place` ran.
  private settled(name: string, { at, loop }: Place): boolean {
    const assigned = this.assignments.assigned.get(name) ?? [];
    return assigned.length === 0 || this.assignments.declared.get(name)?.loop === loop && assigned.every((each) => each.at < at);
  }

  private idle(stmt: Stmt): boolean {
    const counted = stmt.kind === "dup" || stmt.kind === "drop" ? variable(stmt.value) : undefined;
    const type = counted === undefined ? undefined : this.types.get(counted);
    return type !== undefined && plain(this.declarations, type);
  }
}

// The statements without the units nothing reads.
const withoutUnits = (stmts: readonly Stmt[]): readonly Stmt[] => {
  const used = new Set(exprsIn(stmts).flatMap((expr) => expr.kind === "var" ? [expr.name] : []));
  const isUnit = (stmt: Stmt): boolean => stmt.kind === "let" && !used.has(stmt.name) && stmt.value?.kind === "record" && stmt.value.items.length === 0;
  const block = (inner: readonly Stmt[]): readonly Stmt[] => inner.filter((stmt) => !isUnit(stmt)).map((stmt) => blocksWith(stmt, block));
  return block(stmts);
};

/**
 * The function in the form the passes over dup and drop read. One with type parameters stays as it is: its values may lie
 * where the variable that held them first is.
 * @param {Declared} declarations The program's declarations.
 * @param {LipirFunction} item The function.
 * @returns {LipirFunction} The function.
 */
export const straighten = (declarations: Readonly<Declared>, item: Readonly<LipirFunction>): LipirFunction => {
  if (item.typeParameters.length > 0) {return item;}
  const flattened = { ...item, body: flat(item.body) };
  return { ...item, body: withoutUnits(new Straightening(declarations, flattened).straightened(flattened.body)) };
};
