import type { Binder, Expr, LipirFunction, Pattern, Program, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Cases } from "#src/syntax.ts";
import type { Declared } from "#src/lipir/types.ts";
import { cellShape } from "#src/lipir/subtype.ts";
import { declared } from "#src/lipir/types.ts";
import { dispatch } from "#src/syntax.ts";

// Reuse (lipir.typ 재사용, Perceus): a cell a function gives up by `unroll` or `drop` keeps its memory in a token when
// The function held its last reference, and the first cell of the same shape the function builds after it on the same
// Path is built in that token. A token never crosses into a loop body, so each runs at most once per token; a target
// That collects garbage ignores tokens, and one that counts references frees a token nothing built in.

// Where a token may go: the shape of cell it fits and its name.
interface Claim { readonly shape: string; readonly token: string }

// A statement that gives up a cell: the shape of the cell, and the statement that keeps its memory in a token.
interface Release { readonly shape: string; readonly reusing: (token: string) => Stmt }

type Claimed<Node> = Node | undefined;
type ExprClaim = (claim: Readonly<Claim>) => Claimed<Expr>;
type StmtClaim = (claim: Readonly<Claim>) => Claimed<Stmt>;

const nothing = (): undefined => undefined;

const typedBinds = (pattern: Pattern): readonly Binder[] => {
  if (pattern.kind === "bind") {return [pattern];}
  return pattern.kind === "record" ? pattern.items.flatMap((item) => typedBinds(item)) : [];
};

// The variables a statement and the blocks nested in it declare.
const declaredIn = (stmt: Stmt): readonly Binder[] => {
  if (stmt.kind === "let" || stmt.kind === "unrollReuse") {return [stmt];}
  if (stmt.kind === "switch") {return stmt.cases.flatMap(({ pattern, body }) => [...typedBinds(pattern), ...body.flatMap((inner) => declaredIn(inner))]);}
  if (stmt.kind === "loop") {return stmt.body.flatMap((inner) => declaredIn(inner));}
  return stmt.kind === "catch" ? [...stmt.body, ...stmt.handler].flatMap((inner) => declaredIn(inner)) : [];
};

// The type of every variable a function declares; projection names each once.
const variableTypes = (item: Readonly<LipirFunction>): ReadonlyMap<string, Type> => {
  const types = new Map([...item.environment ?? [], item.evidence, ...item.parameters].map(({ name, type }) => [name, type]));
  for (const { name, type } of item.body.flatMap((stmt) => declaredIn(stmt))) {types.set(name, type);}
  return types;
};

// The pass over one function. Claiming recurses through expressions and statements by their case tables, so the tables
// And the methods that dispatch to them live together.
class FunctionReuse {
  private readonly declarations: Declared;
  private readonly types: ReadonlyMap<string, Type>;
  private readonly fresh: () => string;

  // The expression with the first cell it builds of the token's shape built in the token. A cell's value is built before
  // The cell, and only a cell that holds a payload takes a token.
  private readonly exprCases: Cases<Expr, ExprClaim> = {
    var: () => nothing,
    given: () => nothing,
    tag: () => nothing,
    int: () => nothing,
    float: () => nothing,
    empty: () => nothing,
    record: (expr) => (claim) => {
      const items = this.claimList(expr.items, claim);
      return items && { ...expr, items };
    },
    keyed: (expr) => (claim) => {
      const values = this.claimList(expr.entries.map(({ value }) => value), claim);
      return values && { ...expr, entries: expr.entries.map(({ key }, index) => ({ key, value: values[index] })) };
    },
    field: (expr) => (claim) => {
      const record = this.claimExpr(expr.record, claim);
      return record && { ...expr, record };
    },
    slot: (expr) => (claim) => {
      const record = this.claimExpr(expr.record, claim);
      return record && { ...expr, record };
    },
    load: (expr) => (claim) => {
      const cell = this.claimExpr(expr.cell, claim);
      return cell && { ...expr, cell };
    },
    unroll: (expr) => (claim) => {
      const cell = this.claimExpr(expr.cell, claim);
      return cell && { ...expr, cell };
    },
    hole: (expr) => (claim) => {
      const cell = this.claimExpr(expr.cell, claim);
      return cell && { ...expr, cell };
    },
    closure: (expr) => (claim) => {
      const environment = this.claimList(expr.environment ?? [], claim);
      return environment && { ...expr, environment };
    },
    new: (expr) => (claim) => {
      const value = this.claimExpr(expr.value, claim);
      if (value !== undefined) {return { ...expr, value };}
      const fits = expr.reuse === undefined && expr.local !== true && expr.value.kind === "record" && cellShape(this.declarations, expr.type) === claim.shape;
      return fits ? { ...expr, reuse: { kind: "var", name: claim.token } } : undefined;
    },
    call: (expr) => (claim) => {
      const parts = this.claimList([expr.evidence, ...expr.arguments], claim);
      return parts && { ...expr, evidence: parts[0], arguments: parts.slice(1) };
    },
    callRef: (expr) => (claim) => {
      const [callee, ...rest] = [expr.callee, expr.evidence, ...expr.arguments];
      const parts = this.claimList([callee, ...rest], claim);
      return parts && { ...expr, callee: parts[0], evidence: parts[1], arguments: parts.slice(1 + 1) };
    },
  };

  // The statement with the token claimed on every path through it that builds such a cell. A switch runs one case, so
  // Each case may claim it; a catch's handler may run after its body claimed it, so only the body may, and a loop body
  // May run many times, so none may.
  private readonly stmtCases: Cases<Stmt, StmtClaim> = {
    let: (stmt) => (claim) => {
      const value = stmt.value === undefined ? undefined : this.claimExpr(stmt.value, claim);
      return value && { ...stmt, value };
    },
    assign: (stmt) => (claim) => this.withValue(stmt, claim),
    expr: (stmt) => (claim) => this.withValue(stmt, claim),
    return: (stmt) => (claim) => this.withValue(stmt, claim),
    tailcall: (stmt) => (claim) => this.withValue(stmt, claim),
    fill: (stmt) => (claim) => this.withValue(stmt, claim),
    abort: (stmt) => (claim) => this.withValue(stmt, claim),
    dup: () => nothing,
    drop: () => nothing,
    dropReuse: () => nothing,
    unrollReuse: () => nothing,
    break: () => nothing,
    continue: () => nothing,
    loop: () => nothing,
    switch: (stmt) => (claim) => {
      const subject = this.claimExpr(stmt.value, claim);
      if (subject !== undefined) {return { ...stmt, value: subject };}
      const cases = stmt.cases.map((item) => ({ pattern: item.pattern, body: this.claimBlock(item.body, claim) ?? item.body }));
      return cases.some((item: Readonly<{ body: readonly Stmt[] }>, index) => item.body !== stmt.cases[index].body) ? { ...stmt, cases } : undefined;
    },
    catch: (stmt) => (claim) => {
      const body = this.claimBlock(stmt.body, claim);
      return body && { ...stmt, body };
    },
  };

  public constructor(declarations: Readonly<Declared>, item: Readonly<LipirFunction>, fresh: () => string) {
    this.declarations = declarations;
    this.types = variableTypes(item);
    this.fresh = fresh;
  }

  // Each release in a block hands its token to the first fitting cell the statements after it build.
  public block(stmts: readonly Stmt[]): readonly Stmt[] {
    const result = stmts.map((stmt) => this.nested(stmt));
    for (const [index, stmt] of result.entries()) {
      const release = this.releaseOf(stmt);
      const token = release === undefined ? undefined : this.fresh();
      const claimed = release === undefined || token === undefined ? undefined : this.claimBlock(result.slice(index + 1), { shape: release.shape, token });
      if (release !== undefined && token !== undefined && claimed !== undefined) {result.splice(index, claimed.length + 1, release.reusing(token), ...claimed);}
    }
    return result;
  }

  private claimExpr(expr: Expr, claim: Readonly<Claim>): Claimed<Expr> {
    return dispatch(expr, this.exprCases)(claim);
  }

  private claimList(items: readonly Expr[], claim: Readonly<Claim>): Claimed<readonly Expr[]> {
    for (const [index, item] of items.entries()) {
      const found = this.claimExpr(item, claim);
      if (found !== undefined) {return items.with(index, found);}
    }
    return undefined;
  }

  private withValue<Node extends { readonly value: Expr }>(stmt: Node, claim: Readonly<Claim>): Claimed<Node> {
    const value = this.claimExpr(stmt.value, claim);
    return value && { ...stmt, value };
  }

  private claimBlock(stmts: readonly Stmt[], claim: Readonly<Claim>): Claimed<readonly Stmt[]> {
    for (const [index, stmt] of stmts.entries()) {
      const found = dispatch(stmt, this.stmtCases)(claim);
      if (found !== undefined) {return stmts.with(index, found);}
    }
    return undefined;
  }

  private shapeOf(cell: Expr): string | undefined {
    const type = cell.kind === "var" ? this.types.get(cell.name) : undefined;
    return type === undefined ? undefined : cellShape(this.declarations, type);
  }

  private releaseOf(stmt: Stmt): Release | undefined {
    if (stmt.kind === "let" && stmt.value?.kind === "unroll") {
      const { cell } = stmt.value;
      const shape = this.shapeOf(cell);
      return shape === undefined ? undefined : { shape, reusing: (token) => ({ kind: "unrollReuse", name: stmt.name, type: stmt.type, cell, token }) };
    }
    if (stmt.kind !== "drop") {return undefined;}
    const shape = this.shapeOf(stmt.value);
    return shape === undefined ? undefined : { shape, reusing: (token) => ({ kind: "dropReuse", token, value: stmt.value }) };
  }

  private nested(stmt: Stmt): Stmt {
    if (stmt.kind === "switch") {return { ...stmt, cases: stmt.cases.map((item) => ({ pattern: item.pattern, body: this.block(item.body) })) };}
    if (stmt.kind === "loop") {return { ...stmt, body: this.block(stmt.body) };}
    return stmt.kind === "catch" ? { ...stmt, body: this.block(stmt.body), handler: this.block(stmt.handler) } : stmt;
  }
}

/**
 * Builds cells in the memory of cells their function gave up.
 * @param {Program} program The projected program.
 * @returns {Program} The program with its releases and the cells they feed paired through tokens.
 */
export const reuse = (program: Readonly<Program>): Program => {
  const declarations = declared(program);
  let next = 0;
  const fresh = (): string => {
    const name = `token_${next}`;
    next += 1;
    return name;
  };
  return { ...program, functions: program.functions.map((item) => ({ ...item, body: new FunctionReuse(declarations, item, fresh).block(item.body) })) };
};
