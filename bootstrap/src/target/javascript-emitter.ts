import { AbortFlow, abortsTo, emitCatch, emitSwitch } from "#src/target/javascript-control.ts";
import type { Annotation, HostCap, Mode, PointerWidth } from "#src/target/javascript-types.ts";
import type { Expr, LipirFunction, Program, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Group, TailPlan } from "#src/target/javascript-tails.ts";
import { JavaScriptTypes, annotations, argumentsOf, arrowGenerics, local, signatureOf } from "#src/target/javascript-types.ts";
import type { Call } from "#src/target/javascript-control.ts";
import type { Cases } from "#src/syntax.ts";
import { JavaScriptGiven } from "#src/target/javascript-given.ts";
import { JavaScriptHolders } from "#src/target/javascript-holders.ts";
import { JavaScriptValues } from "#src/target/javascript-values.ts";
import type { Offer } from "#src/target/javascript-surface.ts";
import { dispatch } from "#src/syntax.ts";
import { moduleSurface } from "#src/target/javascript-surface.ts";
import { supportRuntime } from "#src/target/javascript-support.ts";

// LIPIR as JavaScript (lipir.typ 백엔드): a record is an array, a cell is its value, a function value is a JavaScript
// Function with its environment bound, and an abort is the return value `[$ltir_abort, boundary, value]`: each call that
// May abort is checked, and the abort goes to the enclosing catch that owns its boundary or out of the function. A callee
// Takes its evidence record as a thunk, which the host's caps expect, and forces it on entry. Memory and reuse are left to
// The garbage collector, and a dup or a drop counts the holders of an array (javascript-counts.ts).

interface Settings { readonly pointerWidth: PointerWidth; readonly entry: string; readonly mode: Mode; readonly hostCaps: readonly HostCap[]; readonly plan: Readonly<TailPlan>; readonly supplied: Readonly<ReadonlySet<string>> }

export class Emitter {
  private readonly entry: string;
  private readonly annotate: Annotation;
  private readonly types: JavaScriptTypes;
  private readonly values: JavaScriptValues;
  private readonly functions: ReadonlyMap<string, LipirFunction>;
  private readonly hostCaps: readonly HostCap[];
  private readonly names: ReadonlyMap<string, string>;
  private readonly plan: TailPlan;
  private readonly given: JavaScriptGiven;
  private readonly holders: JavaScriptHolders;
  private usesEmpty = false;
  private usesCatch = false;
  private usesSwitch = false;
  private usesKey = false;
  private usesEscape = false;
  private readonly flow = new AbortFlow({ conversion: (call: Call): string | undefined => this.values.conversion(call, this.values.result), code: (call: Call): string => dispatch(call, this.exprCases)(), cast: (): string => this.cast, leaving: (code: string): string => this.holders.leaving(code), dropping: (owed: readonly string[]): string => this.holders.dropping(owed) });
  private functionName = "";
  // The function's group, whose members' tail calls continue its loop.
  private current: Group | undefined;
  // The cast of an abort a function not typed to abort passes on, as a call! to a cap that cannot abort makes it.
  private cast = "";
  private readonly render = (expr: Expr, expected?: Type): string => this.expr(expr, expected);
  private readonly untyped = (): string => this.annotate(() => " as any");
  private readonly exprCases: Cases<Expr, (expected?: Type) => string> = {
    var: (expr) => () => local(expr.name),
    given: (expr) => () => this.given.value(expr),
    tag: (expr) => (expected) => expr.text === true || expected !== undefined && this.values.isString(expected) ? JSON.stringify(expr.value) : this.types.layout.value(expr.value),
    int: (expr) => () => this.values.literal(expr.value, expr.type),
    float: (expr) => () => this.values.literal(expr.value, expr.type),
    record: (expr) => (expected) => this.values.record(expr, expected, this.holders.storing),
    keyed: (expr) => (expected) => {
      if (expected?.kind === "keyed" && expected.evidence === true) {
        return `[${JavaScriptValues.evidenceEntries(expr, expected).map(({ value, type }) => this.expr(value, type)).join(", ")}]`;
      }
      return `({${expr.entries.map(({ key, value }) => `[${JSON.stringify(key)}]: ${expected?.kind === "cap" ? this.holders.storing(value, this.values.slot(expected, key)) : this.expr(value, this.values.slot(expected, key))}`).join(", ")}})`;
    },
    field: (expr) => () => `(${this.expr(expr.record)})[${expr.index}]`,
    slot: (expr) => () => `(${this.expr(expr.record)})[${this.values.slotName(expr.record, expr.key)}]`,
    new: (expr) => () => this.holders.storing(expr.value, this.values.payload(expr.type)),
    empty: () => () => {
      this.usesEmpty = true;
      return "$ltir_empty()";
    },
    load: (expr) => () => this.expr(expr.cell),
    unroll: (expr) => () => this.holders.unrolled(expr.cell, this.values.payload(this.values.of(expr.cell))),
    hole: (expr) => () => this.values.hole(expr, this.render, this.untyped),
    closure: (expr) => () => this.closure(expr),
    // A call that is not in tail position runs the bounces its callee may return.
    call: (expr) => () => this.plan.mayBounce.has(expr.callee) ? `$ltir_run(${this.called(expr)})` : this.called(expr),
    // An operation of the platform's is no Lumo function, and gives its result at once whatever its type allows.
    callRef: (expr) => () => {
      const code = this.holders.ending(expr, (callee) => this.running(expr, callee));
      return this.inline(expr) === undefined ? code : this.holders.read(expr, code);
    },
  };

  private readonly stmtCases: Cases<Stmt, string> = {
    let: (stmt) => {
      this.holders.bind(stmt.name, stmt.value);
      return `let ${local(stmt.name)}${this.annotate(() => `${stmt.value === undefined ? "!" : ""}: ${this.types.type(stmt.type)}`)}${stmt.value === undefined ? "" : ` = ${this.expr(stmt.value, stmt.type)}`};`;
    },
    assign: (stmt) => `${local(stmt.name)} = ${this.holders.take(stmt.value, this.values.local(stmt.name))};`,
    expr: (stmt) => {
      const dropped = this.holders.drop(stmt.value);
      if (dropped !== "") { return dropped; }
      return this.flow.hoisted.has(stmt.value) ? "" : `${this.expr(stmt.value)};`;
    },
    parts: (stmt) => this.holders.parts(stmt),
    dup: (stmt) => this.holders.dup(stmt.value),
    drop: (stmt) => this.holders.drop(stmt.value),
    dropReuse: (stmt) => this.holders.drop(stmt.value),
    unrollReuse: (stmt) => `let ${local(stmt.name)}${this.annotate(() => `: ${this.types.type(stmt.type)}`)} = ${this.holders.unrolled(stmt.cell, stmt.type)};`,
    fill: (stmt) => this.values.fill(stmt, { render: this.render, take: this.holders.storing }, this.untyped),
    switch: (stmt) => {
      this.usesSwitch = true;
      const code = emitSwitch(stmt, this.control);
      this.usesKey ||= code.includes("$ltir_key(");
      return stmt.reads === true || this.holders.owned(stmt.value) ? code : `${this.holders.subject(stmt)}; ${code}`;
    },
    loop: (stmt) => `${local(stmt.label)}: while (true) { ${this.stmts(stmt.body)} }`,
    break: (stmt) => `break ${local(stmt.label)};`,
    continue: (stmt) => `continue ${local(stmt.label)};`,
    return: (stmt) => this.holders.leaving(`return ${this.holders.take(stmt.value, this.values.result)};`),
    tailcall: (stmt) => this.flow.hoisted.has(stmt.value) || this.inline(stmt.value) !== undefined ? this.holders.leaving(`return ${this.expr(stmt.value, this.values.result)};`) : this.holders.leavingTail(stmt.value, this.tail(stmt.value)),
    // A with whose clauses never abort is a plain block.
    catch: (stmt) => {
      this.holders.lend(stmt.boundary);
      if (!abortsTo(stmt)) { return `{ ${this.control.stmts(stmt.body)} }`; }
      this.usesCatch = true;
      return emitCatch(stmt, this.control);
    },
    abort: (stmt) => {
      const boundary = this.values.of(stmt.boundary);
      return this.flow.route(`[$ltir_abort, ${this.expr(stmt.boundary)}, ${this.holders.storing(stmt.value, boundary.kind === "boundary" ? boundary.value : undefined)}]${this.annotate(() => " as $ltir_Abort")}`);
    },
  };

  private readonly control = {
    expr: (expr: Expr): string => this.expr(expr),
    stmts: (stmts: readonly Stmt[]): string => this.stmts(stmts),
    type: (type: LipirFunction["result"]): string => this.types.type(type),
    typeOf: (expr: Expr): string => this.types.type(this.values.of(expr)),
    annotate: (content: () => string): string => this.annotate(content),
    within: (frame: Readonly<{ readonly pending: string; readonly label: string }>, emit: () => string): string => this.flow.within(frame, emit),
    route: (abort: string): string => this.flow.route(abort), dropping: (owed: readonly string[]): string => this.holders.dropping(owed),
    integer: (value: string, type: string): string => this.values.literal(value, type),
    integerTag: (value: string, subject: Expr): string | undefined => {
      const target = this.values.numeric({ kind: "tag", value }, this.values.of(subject));
      return target === undefined ? undefined : this.values.literal(value, target.name);
    },
    shapeOf: (expr: Expr): Type => this.values.of(expr),
    layout: (): JavaScriptTypes["layout"] => this.types.layout,
  };

  public constructor(lipir: Readonly<Program>, { pointerWidth, entry, mode, hostCaps, plan, supplied }: Readonly<Settings>) {
    this.entry = entry;
    this.annotate = annotations(mode === "ts");
    this.plan = plan;
    this.types = new JavaScriptTypes(lipir, pointerWidth, { bouncing: this.plan.bouncing });
    this.functions = new Map(lipir.functions.map((item) => [item.name, item]));
    this.values = new JavaScriptValues(lipir, this.functions, { annotate: this.annotate, types: this.types, pointerWidth, kept: (code, type): string => this.holders.counts.value(code, type) });
    this.holders = new JavaScriptHolders(lipir, { annotate: this.annotate, layout: this.types.layout, values: this.values, code: this.render });
    this.hostCaps = hostCaps;
    this.given = new JavaScriptGiven({ annotate: this.annotate, types: this.types, pointerWidth, supplied, counts: this.holders.counts });
    this.names = new Map(lipir.functions.map(({ name }, index) => [name, `$ltir_function_${index}`]));
  }

  public emit(lipir: Readonly<Program>, { runtime, api }: Readonly<Offer>): string {
    const functions = [...lipir.functions.map((item) => this.function(item)), ...[...new Set(this.plan.groups.values())].map((group) => this.group(group, lipir))];
    const surface = moduleSurface({ lipir, runtime, api, hostCaps: this.hostCaps, entry: this.entry, types: this.types, annotate: this.annotate, plan: this.plan, held: (code, type) => this.holders.counts.held(code, type), code: (name) => this.code(name) });
    this.usesEscape ||= surface.escapes;
    const given = this.given.definitions();
    const counts = this.holders.counts.definitions([...functions, ...surface.code, given].join("\n"));
    return [`// Generated by lumo-bootstrap.\n`, this.types.aliases(), this.types.layout.definitions(this.annotate), ...counts, ...this.runtime(), ...this.values.converters(), ...functions, ...surface.code, given].join("\n");
  }

  private runtime(): readonly string[] {
    const aborts = this.flow.checks || this.values.adaptsAbort || [...this.functions.values()].some((item) => item.aborts);
    return supportRuntime(this.annotate, { bounces: this.plan.bouncing, aborts, escapes: this.usesEscape, catches: this.usesCatch, empty: this.usesEmpty, switches: this.usesSwitch, keys: this.usesKey });
  }

  private running(expr: Extract<Call, { readonly kind: "callRef" }>, callee?: string): string {
    if (!this.plan.bouncing) { return this.called(expr, callee); }
    return JavaScriptGiven.performs(expr) ? `(${this.called(expr)}${this.annotate(() => ` as ${this.types.result(this.values.of(expr), false, expr.aborts)}`)})` : `$ltir_run(${this.called(expr, callee)})`;
  }

  private callee(expr: Call): string {
    return `${expr.kind === "call" ? this.code(expr.callee) : `(${this.expr(expr.callee)})`}${this.annotate(() => argumentsOf(expr.typeArguments.map((type) => this.types.type(type))))}`;
  }

  private called(expr: Call, callee?: string): string {
    return this.inline(expr) ?? `${callee ?? this.callee(expr)}(${this.operands(expr)})`;
  }

  private operands(expr: Call): string {
    const call = this.values.call(expr);
    const operands = expr.arguments.map((item, index) => expr.read?.includes(index) === true ? this.expr(item, call.parameters[index]) : this.holders.take(item, call.parameters[index]));
    return [this.given.thunk(expr, this.expr(expr.evidence, call.evidence), call.evidence), ...operands].filter((part) => part !== "").join(", ");
  }

  // A tail call to a member of the current group continues the group's loop at that member; one through a function value
  // Returns a bounce; any other returns what its callee returns, bounces included, to the caller that runs them.
  private tail(expr: Call): string {
    const conversion = this.values.conversion(expr, this.values.result);
    if (expr.kind === "callRef" || this.plan.bouncesDirect(this.functionName, expr.callee)) {return this.bounce(expr, conversion);}
    const group = this.plan.groups.get(expr.callee);
    if (group === undefined || group !== this.current) {return this.tailOutsideGroup(expr, conversion);}
    if (conversion !== undefined) {throw new Error(`internal error: tail group edge ${this.functionName} -> ${expr.callee} changes the result representation`);}
    return `{ ${group.operands} = [${group.members.indexOf(expr.callee)}, ${this.operands(expr)}]; continue ${group.label}; }`;
  }

  private tailOutsideGroup(expr: Extract<Expr, { readonly kind: "call" }>, conversion: string | undefined): string {
    if (conversion !== undefined && this.plan.mayBounce.has(expr.callee)) {return this.bounce(expr, conversion);}
    return `return ${conversion === undefined ? `${this.called(expr)}${expr.aborts ? this.cast : ""}` : this.expr(expr, this.values.result)};`;
  }

  private bounce(expr: Call, conversion: string | undefined): string {
    if (conversion === undefined) {return `return $ltir_bounce(${this.callee(expr)}, [${this.operands(expr)}])${expr.aborts ? this.cast : ""};`;}
    return `return $ltir_converting_bounce(${this.callee(expr)}, [${this.operands(expr)}], ${this.values.tailArguments(expr, conversion)});`;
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
      this.begin(item);
      const { parameters, forced } = signatureOf(item);
      return `case ${index}: { const [, ${parameters.join(", ")}] = ${group.operands}; ${forced} ${this.stmts(item.body)} throw new Error("internal error: a merged function fell through"); }`;
    });
    this.current = undefined;
    const entries = members.map((item, index) => this.groupEntry(item, group, index));
    const operands = this.annotate(() => `: ${members.map((item, index) => `[selector: ${index}, ${this.types.parameters(item, this.annotate).join(", ")}]`).join(" | ")}`);
    const result = this.annotate(() => `: ${members.map((item) => this.types.result(item.result, this.plan.mayBounce.has(item.name), item.aborts)).join(" | ")}`);
    return `const ${group.name} = (${group.operands}${operands})${result} => { ${group.label}: while (true) { switch (${group.operands}[0]) { ${cases.join(" ")} default: throw new Error("internal error: unknown group member"); } } };\n${entries.join("")}`;
  }

  private groupEntry(item: Readonly<LipirFunction>, group: Readonly<Group>, index: number): string {
    const parameters = this.types.parameters(item, this.annotate).join(", ");
    const result = this.annotate(() => `: ${this.types.result(item.result, this.plan.mayBounce.has(item.name), item.aborts)}`);
    return `const ${this.code(item.name)} = (${parameters})${result} => ${group.name}([${index}, ${signatureOf(item).parameters.join(", ")}]);\n`;
  }

  private code(name: string): string {
    const emitted = this.names.get(name);
    if (emitted === undefined) {throw new Error(`internal error: no LIPIR function ${name}`);}
    return emitted;
  }

  private functionOf(name: string): LipirFunction {
    const item = this.functions.get(name);
    if (item === undefined) {throw new Error(`internal error: no LIPIR function ${name}`);}
    return item;
  }

  private closure(expr: Extract<Expr, { readonly kind: "closure" }>): string {
    const types = this.annotate(() => expr.typeArguments?.length === this.functionOf(expr.code).typeParameters.length ? argumentsOf(expr.typeArguments.map((type) => this.types.type(type))) : "");
    const code = `(${this.code(expr.code)}${types})`;
    if (expr.environment === undefined) { return code; }
    const environment = this.values.environment(expr);
    return this.holders.counts.closure(code, environment, expr.environment.map((item, index) => this.holders.storing(item, environment[index])));
  }

  private begin(item: Readonly<LipirFunction>): void {
    this.functionName = item.name;
    this.cast = item.aborts ? "" : this.annotate(() => " as never");
    this.values.begin(item);
    this.holders.begin(item);
  }

  // The environment comes first, so a closure binds it; the evidence thunk is forced only when the body reads it.
  // A member of a group is emitted with its group.
  private function(item: Readonly<LipirFunction>): string {
    if (this.plan.groups.has(item.name)) {return "";}
    const { forced } = signatureOf(item);
    const parameters = this.types.parameters(item, this.annotate).join(", ");
    const generic = this.annotate(() => arrowGenerics(item.typeParameters));
    const result = this.annotate(() => `: ${this.types.result(item.result, this.plan.mayBounce.has(item.name), item.aborts)}`);
    this.begin(item);
    return `const ${this.code(item.name)} = ${generic}(${parameters})${result} => { ${forced} ${this.stmts(item.body)} };\n`;
  }

  private expr(expr: Expr, expected?: Type): string {
    if (expr.kind === "tag" && expr.text === true) { return this.exprCases.tag(expr)(); }
    const target = expected !== undefined && expr.kind === "tag" ? this.values.numeric(expr, expected) : undefined;
    if (expr.kind === "tag" && target !== undefined) { return this.values.literal(expr.value, target.name); }
    const code = this.flow.hoisted.get(expr) ?? dispatch(expr, this.exprCases)(expected);
    if (expected === undefined || expr.kind === "record" || expr.kind === "keyed" || expr.kind === "empty") { return code; }
    const widening = this.values.conversion(expr, expected);
    return widening === undefined ? code : `${widening}(${code})`;
  }

  // An operation of the platform's that is one step of JavaScript, which only reads the array it is given.
  private inline(expr: Call): string | undefined {
    return this.given.inline(expr, () => expr.arguments.map((item, index) => index === 0 ? this.expr(item) : this.expr(item, this.values.call(expr).parameters[index])));
  }

  private stmts(stmts: readonly Stmt[]): string {
    return stmts.map((stmt) => this.stmt(stmt)).filter((code) => code !== "").join(" ");
  }

  private stmt(stmt: Stmt): string {
    const { code: before, calls } = this.flow.hoist(stmt);
    try {
      const code = dispatch(stmt, this.stmtCases);
      return before === "" ? code : `${before} ${code}`;
    } finally {
      this.flow.release(calls);
    }
  }
}

