import type { Expr, LipirFunction, Pattern, Program, Stmt } from "#src/lipir/syntax.ts";
import type { Group, TailPlan } from "#src/target/javascript-tails.ts";
import { checkTargetLiteral, defaultPointerWidth, targetInteger } from "#src/types/integers.ts";
import type { Cases } from "#src/syntax.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import type { Run } from "#src/target/main-result.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { dispatch } from "#src/syntax.ts";
import { entryName } from "#src/link.ts";
import { freeVariables } from "#src/lipir/names.ts";
import { integerEntry } from "#src/target/javascript-runtime.ts";
import { planTails } from "#src/target/javascript-tails.ts";
import { returnsCode } from "#src/target/main-result.ts";
import { toLipir } from "#src/lipir/lipir.ts";

// LIPIR as JavaScript (lipir.typ 백엔드): a record is an array, a cell is its value, a function value is a JavaScript
// Function with its environment bound, and an abort throws the boundary's symbol. A callee takes its evidence record as
// A thunk, which the host's caps expect, and forces it on entry. dup, drop and reuse are left to the garbage collector.

// A tail call through a function value returns a bounce, and the nearest caller that runs bounces calls it next.
const bounceRuntime = `class $ltir_Bounce { constructor(callee, operands) { this.callee = callee; this.operands = operands; } }
const $ltir_run = (result) => { let next = result; while (next instanceof $ltir_Bounce) { next = next.callee(...next.operands); } return next; };
`;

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

// A function's JavaScript parameters, its environment first so a closure binds it, and the statement that forces its
// Evidence thunk when the body reads the evidence.
const signatureOf = (item: Readonly<LipirFunction>): { readonly parameters: readonly string[]; readonly forced: string } => {
  const evidence = item.evidence.name;
  const thunk = `${local(evidence)}_thunk`;
  const forced = freeVariables(item.body, []).includes(evidence) ? `const ${local(evidence)} = ${thunk}();` : "";
  return { parameters: [...(item.environment ?? []).map(({ name }) => local(name)), thunk, ...item.parameters.map(({ name }) => local(name))], forced };
};

class Emitter {
  private readonly pointerWidth: PointerWidth;
  private readonly entry: string;
  private readonly names = new Map<string, string>();
  private plan: TailPlan = { groups: new Map(), bouncing: false, mayBounce: new Set() };
  // The group of the function being emitted, whose members' tail calls continue its loop.
  private current: Group | undefined;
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
    // A call that is not in tail position runs the bounces its callee may return.
    call: (expr) => this.plan.mayBounce.has(expr.callee) ? `$ltir_run(${this.direct(expr)})` : this.direct(expr),
    callRef: (expr) => this.plan.bouncing ? `$ltir_run(${this.applied(expr)})` : this.applied(expr),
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
    tailcall: (stmt) => this.tail(stmt.value),
    catch: (stmt) => this.caught(stmt),
    abort: (stmt) => `throw { $ltir: ${this.expr(stmt.boundary)}, value: ${this.expr(stmt.value)} };`,
  };

  public constructor(pointerWidth: PointerWidth, entry: string) {
    this.pointerWidth = pointerWidth;
    this.entry = entry;
  }

  public emit(lipir: Readonly<Program>, program: TypedProgram): string {
    for (const [index, { name }] of lipir.functions.entries()) {this.names.set(name, `$ltir_function_${index}`);}
    this.plan = planTails(lipir);
    const functions = [...lipir.functions.map((item) => this.function(item)), ...[...new Set(this.plan.groups.values())].map((group) => this.group(group, lipir))];
    const exported = [...lipir.exports].map(([name, code]: readonly [string, string], index) => this.exported(name, code, index));
    const main = exported.find(({ name }) => name === this.entry);
    const entry = "$ltir_entry";
    const setup = main === undefined ? "" : integerEntry(program, main.emitted, { entry, main: this.entry, pointerWidth: this.pointerWidth });
    // The host starts the program at the export named main.
    const exports = exported.map(({ name, emitted }) => name === this.entry ? `${setup === "" ? emitted : entry} as "main"` : `${emitted} as ${JSON.stringify(name)}`).join(", ");
    return [`// Generated by lumo-bootstrap.\n`, ...this.plan.bouncing ? [bounceRuntime] : [], ...functions, ...exported.map(({ wrapper }) => wrapper), setup, `export { ${exports} };\n`].join("\n");
  }

  // An exported function that may return a bounce runs it before it hands its result to the host.
  private exported(name: string, code: string, index: number): { readonly name: string; readonly emitted: string; readonly wrapper: string } {
    if (!this.plan.mayBounce.has(code)) {return { name, emitted: this.code(code), wrapper: "" };}
    const emitted = `$ltir_export_${index}`;
    return { name, emitted, wrapper: `const ${emitted} = (...operands) => $ltir_run(${this.code(code)}(...operands));\n` };
  }

  private direct(expr: Extract<Expr, { readonly kind: "call" }>): string {
    return `${this.code(expr.callee)}(${this.operands(expr)})`;
  }

  private applied(expr: Extract<Expr, { readonly kind: "callRef" }>): string {
    return `(${this.expr(expr.callee)})(${this.operands(expr)})`;
  }

  private operands(expr: Extract<Expr, { readonly kind: "call" | "callRef" }>): string {
    return [this.evidenceThunk(expr.evidence), this.list(expr.arguments)].filter((part) => part !== "").join(", ");
  }

  // A tail call to a member of the current group continues the group's loop at that member; one through a function value
  // Returns a bounce; any other returns what its callee returns, bounces included, to the caller that runs them.
  private tail(expr: Extract<Expr, { readonly kind: "call" | "callRef" }>): string {
    if (expr.kind === "callRef") {return `return new $ltir_Bounce(${this.expr(expr.callee)}, [${this.operands(expr)}]);`;}
    const group = this.plan.groups.get(expr.callee);
    if (group === undefined || group !== this.current) {return `return ${this.direct(expr)};`;}
    return `{ ${group.operands} = [${this.operands(expr)}]; ${group.selector} = ${group.members.indexOf(expr.callee)}; continue ${group.label}; }`;
  }

  // A group is one function that loops over a switch on which member runs; each member enters it at its own case.
  private group(group: Readonly<Group>, lipir: Readonly<Program>): string {
    const members = group.members.map((name) => {
      const item = lipir.functions.find((candidate) => candidate.name === name);
      if (item === undefined || item.environment !== undefined) {throw new Error(`internal error: ${name} cannot join a tail call group`);}
      return item;
    });
    this.current = group;
    const cases = members.map((item, index) => {
      const { parameters, forced } = signatureOf(item);
      return `case ${index}: { const [${parameters.join(", ")}] = ${group.operands}; ${forced} ${this.stmts(item.body)} throw new Error("internal error: a merged function fell through"); }`;
    });
    this.current = undefined;
    const entries = members.map((item, index) => {
      const { parameters } = signatureOf(item);
      return `const ${this.code(item.name)} = (${parameters.join(", ")}) => ${group.name}(${index}, [${parameters.join(", ")}]);\n`;
    });
    return `const ${group.name} = (${group.selector}, ${group.operands}) => { ${group.label}: while (true) { switch (${group.selector}) { ${cases.join(" ")} default: throw new Error("internal error: unknown group member"); } } };\n${entries.join("")}`;
  }

  private code(name: string): string {
    const emitted = this.names.get(name);
    if (emitted === undefined) {throw new Error(`internal error: no LIPIR function ${name}`);}
    return emitted;
  }

  // The environment comes first, so a closure binds it; the evidence thunk is forced only when the body reads it.
  // A member of a group is emitted with its group.
  private function(item: Readonly<LipirFunction>): string {
    if (this.plan.groups.has(item.name)) {return "";}
    const { parameters, forced } = signatureOf(item);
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

// The target fixes the width of usize and isize; LTIR leaves it open. A program lumo run or lumo test runs fails to build
// When its main does not fit the ending; a host that reads main's value directly, as in-process tests do, leaves it out.
export const emit = (program: TypedProgram, options: { readonly pointerWidth?: PointerWidth } & Partial<Run> = {}): string => {
  const lipir = toLipir(program);
  if (options.ending !== undefined) {returnsCode(lipir, { ending: options.ending, root: options.root });}
  return new Emitter(options.pointerWidth ?? defaultPointerWidth, entryName(options.root)).emit(lipir, program);
};
