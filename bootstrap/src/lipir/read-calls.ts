import type { Expr, LipirFunction, Stmt, Type } from "#src/lipir/syntax.ts";
import { blocksWith, exprWith, exprsWith, keepName, keepType } from "#src/lipir/rewrite.ts";
import { callsOf, readBy } from "#src/lipir/reads.ts";
import type { CallExpr } from "#src/lipir/counts.ts";
import type { Declared } from "#src/lipir/types.ts";
import type { Reads } from "#src/lipir/reads.ts";
import type { Rewrite } from "#src/lipir/rewrite.ts";
import { isSubtype } from "#src/lipir/subtype.ts";
import { stmtParts } from "#src/lipir/names.ts";
import { typeOf } from "#src/lipir/typing.ts";

// The calls of functions that only read an operand (lipir.typ 읽기만 하는 값): `f(x)` becomes `f(read x); drop x`, since
// Whoever calls keeps the reference and gives it up after the call.

interface Context { readonly declarations: Declared; readonly functions: Readonly<ReadonlyMap<string, LipirFunction>>; readonly reads: Reads; readonly loops: (caller: string, callee: string) => boolean }

// An operand after it was given a variable: the variable's name when the call reads it, and the statement that declares
// The variable when the operand was none.
interface Operand { readonly value: Expr; readonly read?: string; readonly made?: readonly Stmt[] }

const variable = (name: string): Expr => ({ kind: "var", name });
const isAtom = ({ kind }: Expr): boolean => ["var", "tag", "int", "float"].includes(kind);

const isSame = (declarations: Readonly<Declared>, left: Type, right: Type): boolean => isSubtype(declarations, left, right) && isSubtype(declarations, right, left);

const replaced = (stmt: Stmt, call: CallExpr, value: Expr): Stmt => {
  const to: Rewrite = { name: keepName, type: keepType, expr: (expr) => expr === call ? value : exprWith(expr, to) };
  return exprsWith(stmt, to.expr);
};

class ReadCalls {
  private readonly context: Context;
  private readonly item: LipirFunction;
  // The type of every variable of the function; the ones this declares are added.
  private readonly types: Map<string, Type>;
  private next = 0;

  public constructor(context: Readonly<Context>, item: Readonly<LipirFunction>, types: Readonly<Map<string, Type>>) {
    this.context = context;
    this.item = item;
    this.types = types;
  }

  // The calls that have a place after them.
  public marked(stmts: readonly Stmt[]): readonly Stmt[] {
    return stmts.flatMap((stmt) => stmt.kind === "tailcall" ? [stmt] : this.stmt(blocksWith(stmt, (inner) => this.marked(inner))));
  }

  // The tail calls that would give up what their callee only reads. One in no loop of tail calls becomes a call with a
  // Return after it.
  public untailed(stmts: readonly Stmt[]): readonly Stmt[] {
    return stmts.flatMap((stmt) => {
      if (stmt.kind !== "tailcall") {return [blocksWith(stmt, (inner) => this.untailed(inner))];}
      return stmt.value.kind === "call" && !this.context.loops(this.item.name, stmt.value.callee) ? this.stmt(stmt) : [stmt];
    });
  }

  // A call beside another in one statement stays as it is, to keep the order they run in.
  private stmt(stmt: Stmt): readonly Stmt[] {
    const calls = stmtParts(stmt).exprs.flatMap((value) => callsOf({ kind: "expr", value }));
    const [call] = calls;
    return calls.length === 1 && this.unread(call).length > 0 ? this.reading(stmt, call) : [stmt];
  }

  // The operands a call gives up though its callee only reads them.
  private unread(call: CallExpr): readonly number[] {
    return readBy(call, this.context.reads).filter((at) => call.read?.includes(at) !== true);
  }

  private reading(stmt: Stmt, call: CallExpr): readonly Stmt[] {
    const operands = this.operands(call);
    const [made, read] = [operands.flatMap((each) => each.made ?? []), operands.flatMap((each) => each.read ?? [])];
    const value: CallExpr = { ...call, arguments: operands.map((operand) => operand.value), read: readBy(call, this.context.reads), ...call.aborts && { owed: [...call.owed ?? [], ...read] } };
    const drops = read.map((name): Stmt => ({ kind: "drop", value: variable(name) }));
    if (drops.length === 0 || (stmt.kind === "let" || stmt.kind === "assign") && stmt.value === call) {return [...made, replaced(stmt, call, value), ...drops];}
    const result = this.named(value, this.typeOf(call), false);
    return [...made, ...result.made ?? [], ...drops, replaced(stmt, call, result.value)];
  }

  // Each operand of a call. One the call reads needs a variable of the type it is read at to give up after the call,
  // Except a literal, which nothing counts. The operands before one that is given a variable are given theirs too, so
  // That all are evaluated in the same order.
  private operands(call: CallExpr): readonly Operand[] {
    const reads = new Set(this.unread(call).filter((at) => call.arguments[at].kind !== "tag"));
    const unfit = new Set([...reads].filter((at) => !this.fits(call, at)));
    const last = Math.max(...unfit);
    return call.arguments.map((value, at) => {
      if (unfit.has(at) || !reads.has(at) && at < last && !isAtom(value)) {return this.named(value, this.taken(call, at), reads.has(at));}
      return value.kind === "var" && reads.has(at) ? { value, read: value.name } : { value };
    });
  }

  private fits(call: CallExpr, at: number): boolean {
    return call.arguments[at].kind === "var" && isSame(this.context.declarations, this.typeOf(call.arguments[at]), this.taken(call, at));
  }

  // The type a callee takes an operand at.
  private taken(call: CallExpr, at: number): Type {
    const parameter = call.kind === "call" ? this.context.functions.get(call.callee)?.parameters.at(at) : undefined;
    return parameter?.type ?? this.typeOf(call.arguments[at]);
  }

  private named(value: Expr, type: Type, read: boolean): Operand {
    const name = `read_${this.next}`;
    this.next += 1;
    this.types.set(name, type);
    return { value: variable(name), made: [{ kind: "let", name, type, value }], ...read && { read: name } };
  }

  private typeOf(expr: Expr): Type {
    return typeOf(expr, { ...this.context, variables: this.types, fail: (message) => {throw new Error(`internal error: LIPIR ${this.item.name}: ${message}`);} });
  }
}

export { ReadCalls, isSame };
export type { Context };
