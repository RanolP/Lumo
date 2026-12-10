import type { Expr, LipirFunction, Pattern, Program, Stmt } from "#src/lipir/syntax.ts";
import { checkTargetLiteral, defaultPointerWidth, targetInteger } from "#src/types/integers.ts";
import type { Cases } from "#src/syntax.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { dispatch } from "#src/syntax.ts";
import { freeVariables } from "#src/lipir/names.ts";
import { integerEntry } from "#src/target/javascript-runtime.ts";
import { toLipir } from "#src/lipir/lipir.ts";

// LIPIR as JavaScript (lipir.typ 백엔드): a record is an array, a cell is its value, a function value is a JavaScript
// Function with its environment bound, and an abort throws the boundary's symbol. A callee takes its evidence record as
// A thunk, which the host's caps expect, and forces it on entry. dup, drop and reuse are left to the garbage collector.

const nonExhaustive = 'throw new Error("non-exhaustive LTIR match");';

const local = (name: string): string => `$ltir_${name}`;

// The test a pattern makes of a value, and the constants it binds from it.
const condition = (pattern: Pattern, value: string): string => {
  switch (pattern.kind) {
    case "bind": { return "true";
    }
    case "tag": { return `${value} === ${JSON.stringify(pattern.value)}`;
    }
    case "int": { return `${value} === ${pattern.value}`;
    }
    case "record": { return `Array.isArray(${value}) && ${value}.length === ${pattern.items.length}${pattern.items.map((item, index) => ` && (${condition(item, `${value}[${index}]`)})`).join("")}`;
    }
    default: { return pattern satisfies never;
    }
  }
};

const bindings = (pattern: Pattern, value: string): readonly string[] => {
  if (pattern.kind === "bind") {return [`const ${local(pattern.name)} = ${value};`];}
  return pattern.kind === "record" ? pattern.items.flatMap((item, index) => bindings(item, `${value}[${index}]`)) : [];
};

class Emitter {
  private readonly pointerWidth: PointerWidth;
  private readonly names = new Map<string, string>();
  private readonly exprCases: Cases<Expr, string> = {
    var: (expr) => local(expr.name),
    tag: (expr) => JSON.stringify(expr.value),
    int: (expr) => this.integer(expr.value, expr.type),
    record: (expr) => `[${this.list(expr.items)}]`,
    keyed: (expr) => `({${expr.entries.map(({ key, value }) => `[${JSON.stringify(key)}]: ${this.expr(value)}`).join(", ")}})`,
    field: (expr) => `(${this.expr(expr.record)})[${expr.index}]`,
    slot: (expr) => `(${this.expr(expr.record)})[${JSON.stringify(expr.key)}]`,
    new: (expr) => this.expr(expr.value),
    empty: () => "undefined",
    load: (expr) => this.expr(expr.cell),
    unroll: (expr) => this.expr(expr.cell),
    // A hole held in a variable is its cell and index.
    hole: (expr) => `[${this.expr(expr.cell)}, ${expr.index}]`,
    closure: (expr) => expr.environment === undefined ? this.code(expr.code) : `${this.code(expr.code)}.bind(undefined, ${this.list(expr.environment)})`,
    call: (expr) => `${this.code(expr.callee)}(${[this.evidenceThunk(expr.evidence), this.list(expr.arguments)].filter((part) => part !== "").join(", ")})`,
    callRef: (expr) => `(${this.expr(expr.callee)})(${[this.evidenceThunk(expr.evidence), this.list(expr.arguments)].filter((part) => part !== "").join(", ")})`,
  };

  private readonly stmtCases: Cases<Stmt, string> = {
    let: (stmt) => stmt.value === undefined ? `let ${local(stmt.name)};` : `let ${local(stmt.name)} = ${this.expr(stmt.value)};`,
    assign: (stmt) => `${local(stmt.name)} = ${this.expr(stmt.value)};`,
    expr: (stmt) => `${this.expr(stmt.value)};`,
    dup: () => "",
    drop: () => "",
    dropReuse: () => "",
    unrollReuse: (stmt) => `let ${local(stmt.name)} = ${this.expr(stmt.cell)};`,
    fill: (stmt) => this.fill(stmt.hole, this.expr(stmt.value)),
    switch: (stmt) => this.switch(stmt),
    loop: (stmt) => `${local(stmt.label)}: while (true) { ${this.stmts(stmt.body)} }`,
    break: (stmt) => `break ${local(stmt.label)};`,
    continue: (stmt) => `continue ${local(stmt.label)};`,
    return: (stmt) => `return ${this.expr(stmt.value)};`,
    catch: (stmt) => this.caught(stmt),
    abort: (stmt) => `throw { $ltir: ${this.expr(stmt.boundary)}, value: ${this.expr(stmt.value)} };`,
  };

  public constructor(pointerWidth: PointerWidth) {
    this.pointerWidth = pointerWidth;
  }

  public emit(lipir: Readonly<Program>, program: TypedProgram): string {
    for (const [index, { name }] of lipir.functions.entries()) {this.names.set(name, `$ltir_function_${index}`);}
    const functions = lipir.functions.map((item) => this.function(item));
    const main = lipir.exports.get("main");
    const entry = "$ltir_entry";
    const setup = main === undefined ? "" : integerEntry(program, this.code(main), { entry, pointerWidth: this.pointerWidth });
    const exports = [...lipir.exports].map(([exported, name]: readonly [string, string]) => `${exported === "main" && setup !== "" ? entry : this.code(name)} as ${JSON.stringify(exported)}`).join(", ");
    return [`// Generated by lumo-bootstrap.\n`, ...functions, setup, `export { ${exports} };\n`].join("\n");
  }

  private code(name: string): string {
    const emitted = this.names.get(name);
    if (emitted === undefined) {throw new Error(`internal error: no LIPIR function ${name}`);}
    return emitted;
  }

  // The environment comes first, so a closure binds it; the evidence thunk is forced only when the body reads it.
  private function(item: Readonly<LipirFunction>): string {
    const evidence = item.evidence.name;
    const thunk = `${local(evidence)}_thunk`;
    const forced = freeVariables(item.body, []).includes(evidence) ? `const ${local(evidence)} = ${thunk}();` : "";
    const parameters = [...(item.environment ?? []).map(({ name }) => local(name)), thunk, ...item.parameters.map(({ name }) => local(name))];
    return `const ${this.code(item.name)} = (${parameters.join(", ")}) => { ${forced} ${this.stmts(item.body)} };\n`;
  }

  private integer(value: string, type: string): string {
    checkTargetLiteral(BigInt(value), type, this.pointerWidth);
    return targetInteger(type, this.pointerWidth).endsWith("64") ? `${value}n` : value;
  }

  private evidenceThunk(evidence: Expr): string {
    return `() => (${this.expr(evidence)})`;
  }

  private expr(expr: Expr): string {
    return dispatch(expr, this.exprCases);
  }

  private list(items: readonly Expr[]): string {
    return items.map((item) => this.expr(item)).join(", ");
  }

  private stmts(stmts: readonly Stmt[]): string {
    return stmts.map((stmt) => this.stmt(stmt)).filter((code) => code !== "").join(" ");
  }

  private fill(hole: Expr, value: string): string {
    if (hole.kind === "hole") {return `${this.expr(hole.cell)}[${hole.index}] = ${value};`;}
    const held = this.expr(hole);
    return `${held}[0][${held}[1]] = ${value};`;
  }

  private switch(stmt: Extract<Stmt, { readonly kind: "switch" }>): string {
    const subject = stmt.value.kind === "var" ? local(stmt.value.name) : "$ltir_subject";
    const head = stmt.value.kind === "var" ? "" : `const ${subject} = ${this.expr(stmt.value)}; `;
    const cases = stmt.cases.map(({ pattern, body }) => `if (${condition(pattern, subject)}) { ${[...bindings(pattern, subject), this.stmts(body)].join(" ")} }`);
    return `{ ${head}${cases.join(" else ")} else { ${nonExhaustive} } }`;
  }

  private caught(stmt: Extract<Stmt, { readonly kind: "catch" }>): string {
    const [boundary, thrown] = [local(stmt.boundary), `${local(stmt.caught)}_thrown`];
    return `{ const ${boundary} = Symbol(); try { ${this.stmts(stmt.body)} } catch (${thrown}) { if (!${thrown} || ${thrown}.$ltir !== ${boundary}) { throw ${thrown}; } const ${local(stmt.caught)} = ${thrown}.value; ${this.stmts(stmt.handler)} } }`;
  }

  private stmt(stmt: Stmt): string {
    return dispatch(stmt, this.stmtCases);
  }
}

// The target fixes the width of usize and isize; LTIR leaves it open.
export const emit = (program: TypedProgram, options: { readonly pointerWidth?: PointerWidth } = {}): string => new Emitter(options.pointerWidth ?? defaultPointerWidth).emit(toLipir(program), program);
