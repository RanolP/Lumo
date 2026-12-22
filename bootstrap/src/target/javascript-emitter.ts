import { AbortFlow, abortRuntime, catchRuntime, emitCatch, emitSwitch, emptyRuntime, keyRuntime, matchRuntime, returnsAbort } from "#src/target/javascript-control.ts";
import { type JavaScriptLayout, access } from "#src/target/javascript-layout.ts";
import type { Annotation, HostCap, Mode, PointerWidth } from "#src/target/javascript-types.ts";
import type { Expr, LipirFunction, Program, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Group, TailPlan } from "#src/target/javascript-tails.ts";
import { JavaScriptTypes, annotations, argumentsOf, arrowGenerics, generics, local, signatureOf } from "#src/target/javascript-types.ts";
import { hostEntry, hostRuntime } from "#src/target/javascript-runtime.ts";
import type { Call } from "#src/target/javascript-control.ts";
import type { Cases } from "#src/syntax.ts";
import type { EntryRuntime } from "#src/target/javascript-runtime.ts";
import { JavaScriptValues } from "#src/target/javascript-values.ts";
import { bounceRuntime } from "#src/target/javascript-bounces.ts";
import { dispatch } from "#src/syntax.ts";
import { freeVariables } from "#src/lipir/names.ts";
import { hostBundle } from "#src/target/javascript-host.ts";

// LIPIR as JavaScript (lipir.typ 백엔드): a record is an array, a cell is its value, a function value is a JavaScript
// Function with its environment bound, and an abort is the return value `[$ltir_abort, boundary, value]`: each call that
// May abort is checked, and the abort goes to the enclosing catch that owns its boundary or out of the function. A callee
// Takes its evidence record as a thunk, which the host's caps expect, and forces it on entry. dup, drop and reuse are left
// To the garbage collector.

interface Settings { readonly pointerWidth: PointerWidth; readonly entry: string; readonly mode: Mode; readonly hostCaps: readonly HostCap[]; readonly plan: Readonly<TailPlan> }

export class Emitter {
  private readonly entry: string;
  private readonly annotate: Annotation;
  private readonly types: JavaScriptTypes;
  private readonly values: JavaScriptValues;
  private readonly functions: ReadonlyMap<string, LipirFunction>;
  private readonly hostCaps: readonly HostCap[];
  private readonly names = new Map<string, string>();
  private readonly plan: TailPlan;
  private usesEmpty = false;
  private usesCatch = false;
  private usesSwitch = false;
  private usesKey = false;
  private usesEscape = false;
  private readonly flow = new AbortFlow({ conversion: (call: Call): string | undefined => this.values.conversion(call, this.values.result), code: (call: Call): string => dispatch(call, this.exprCases)(), cast: (): string => this.cast });
  // The group of the function being emitted, whose members' tail calls continue its loop.
  private current: Group | undefined;
  private functionName = "";
  // The cast of an abort a function not typed to abort passes on, as a call! to a cap that cannot abort makes it.
  private cast = "";
  private readonly exprCases: Cases<Expr, (expected?: Type) => string> = {
    var: (expr) => () => local(expr.name),
    tag: (expr) => (expected) => expr.text === true || expected !== undefined && this.values.isString(expected) ? JSON.stringify(expr.value) : this.types.layout.value(expr.value),
    int: (expr) => () => this.values.literal(expr.value, expr.type),
    record: (expr) => (expected) => {
      const type = this.values.built(expr, expected);
      const items = type?.items ?? [];
      return this.types.layout.record(JavaScriptValues.variantOf(expr, type), expr.items.map((item, index) => this.expr(item, items[index])));
    },
    keyed: (expr) => (expected) => {
      if (expected?.kind === "keyed" && expected.evidence === true) {
        return `[${JavaScriptValues.evidenceEntries(expr, expected).map(({ value, type }) => this.expr(value, type)).join(", ")}]`;
      }
      return `({${expr.entries.map(({ key, value }) => `[${JSON.stringify(key)}]: ${this.expr(value, this.values.slot(expected, key))}`).join(", ")}})`;
    },
    field: (expr) => () => `(${this.expr(expr.record)})[${expr.index}]`,
    slot: (expr) => () => `(${this.expr(expr.record)})[${this.values.slotName(expr.record, expr.key)}]`,
    new: (expr) => () => this.expr(expr.value, this.values.payload(expr.type)),
    empty: () => () => {
      this.usesEmpty = true;
      return "$ltir_empty()";
    },
    load: (expr) => () => this.expr(expr.cell),
    unroll: (expr) => () => this.expr(expr.cell),
    // A hole held in a variable is the object that holds it and its key there.
    hole: (expr) => () => {
      const tag = expr.tag ?? this.values.held(expr.cell);
      const cell = this.expr(expr.cell);
      if (tag === undefined) { return `[${cell}, ${expr.index}]`; }
      const path = this.types.layout.path(tag, expr.index);
      const holder = path.length === 1 ? cell : access(this.annotate(() => `(${cell} as any)`) || cell, path.slice(0, -1));
      return `[${holder}, ${JSON.stringify(path.at(-1))}]`;
    },
    closure: (expr) => () => this.closure(expr),
    // A call that is not in tail position runs the bounces its callee may return.
    call: (expr) => () => this.plan.mayBounce.has(expr.callee) ? `$ltir_run(${this.called(expr)})` : this.called(expr),
    callRef: (expr) => () => this.plan.bouncing ? `$ltir_run(${this.called(expr)})` : this.called(expr),
  };

  private readonly stmtCases: Cases<Stmt, string> = {
    let: (stmt) => `let ${local(stmt.name)}${this.annotate(() => `${stmt.value === undefined ? "!" : ""}: ${this.types.type(stmt.type)}`)}${stmt.value === undefined ? "" : ` = ${this.expr(stmt.value, stmt.type)}`};`,
    assign: (stmt) => `${local(stmt.name)} = ${this.expr(stmt.value, this.values.local(stmt.name))};`,
    expr: (stmt) => this.flow.hoisted.has(stmt.value) ? "" : `${this.expr(stmt.value)};`,
    dup: () => "",
    drop: () => "",
    dropReuse: () => "",
    unrollReuse: (stmt) => `let ${local(stmt.name)}${this.annotate(() => `: ${this.types.type(stmt.type)}`)} = ${this.expr(stmt.cell)};`,
    fill: (stmt) => this.fill(stmt.hole, stmt.value),
    switch: (stmt) => {
      this.usesSwitch = true;
      const code = emitSwitch(stmt, this.control);
      this.usesKey ||= code.includes("$ltir_key(");
      return code;
    },
    loop: (stmt) => `${local(stmt.label)}: while (true) { ${this.stmts(stmt.body)} }`,
    break: (stmt) => `break ${local(stmt.label)};`,
    continue: (stmt) => `continue ${local(stmt.label)};`,
    return: (stmt) => `return ${this.expr(stmt.value, this.values.result)};`,
    tailcall: (stmt) => this.flow.hoisted.has(stmt.value) ? `return ${this.expr(stmt.value, this.values.result)};` : this.tail(stmt.value),
    // Only a body that names the boundary can abort to it: a with whose clauses never abort is a plain block.
    catch: (stmt) => {
      if (!freeVariables(stmt.body, []).includes(stmt.boundary)) { return `{ ${this.control.stmts(stmt.body)} }`; }
      this.usesCatch = true;
      return emitCatch(stmt, this.control);
    },
    abort: (stmt) => {
      const boundary = this.values.of(stmt.boundary);
      return this.flow.route(`[$ltir_abort, ${this.expr(stmt.boundary)}, ${this.expr(stmt.value, boundary.kind === "boundary" ? boundary.value : undefined)}]${this.annotate(() => " as $ltir_Abort")}`);
    },
  };

  private readonly control = {
    expr: (expr: Expr): string => this.expr(expr),
    stmts: (stmts: readonly Stmt[]): string => this.stmts(stmts),
    type: (type: LipirFunction["result"]): string => this.types.type(type),
    typeOf: (expr: Expr): string => this.types.type(this.values.of(expr)),
    annotate: (content: () => string): string => this.annotate(content),
    within: (frame: Readonly<{ readonly pending: string; readonly label: string }>, emit: () => string): string => this.flow.within(frame, emit),
    route: (abort: string): string => this.flow.route(abort), integer: (value: string, type: string): string => this.values.literal(value, type),
    integerTag: (value: string, subject: Expr): string | undefined => {
      const target = this.values.numeric({ kind: "tag", value }, this.values.of(subject));
      return target === undefined ? undefined : this.values.literal(value, target.name);
    },
    shapeOf: (expr: Expr): Type => this.values.of(expr),
    layout: (): JavaScriptLayout => this.types.layout,
  };

  public constructor(lipir: Readonly<Program>, { pointerWidth, entry, mode, hostCaps, plan }: Readonly<Settings>) {
    this.entry = entry;
    this.annotate = annotations(mode === "ts");
    this.plan = plan;
    this.types = new JavaScriptTypes(lipir, pointerWidth, this.plan.bouncing);
    this.functions = new Map(lipir.functions.map((item) => [item.name, item]));
    this.values = new JavaScriptValues(lipir, this.functions, { annotate: this.annotate, types: this.types, pointerWidth });
    this.hostCaps = hostCaps;
    for (const [index, { name }] of lipir.functions.entries()) {this.names.set(name, `$ltir_function_${index}`);}
  }

  public emit(lipir: Readonly<Program>, runtime: Readonly<EntryRuntime> | undefined): string {
    const functions = [...lipir.functions.map((item) => this.function(item)), ...[...new Set(this.plan.groups.values())].map((group) => this.group(group, lipir))];
    const exported = [...lipir.exports].filter(([name]: readonly [string, string]) => this.hostCaps.length === 0 || name === this.entry).map(([name, code]: readonly [string, string], index) => this.exported(name, code, index));
    const main = exported.find(({ name }) => name === this.entry);
    const entry = "$ltir_entry";
    const setup = main === undefined ? "" : this.setup(runtime, main, entry);
    // The host starts the program at the export named main.
    const exports = exported.map(({ name, emitted }) => name === this.entry ? `${entry} as "main"` : `${emitted} as ${JSON.stringify(name)}`).join(", ");
    return [`// Generated by lumo-bootstrap.\n`, this.types.aliases(), ...this.runtime(), ...this.values.converters(), ...functions, ...exported.map(({ wrapper }) => wrapper), setup, `export { ${exports} };\n`].join("\n");
  }

  private setup(runtime: Readonly<EntryRuntime> | undefined, main: Readonly<{ readonly code: string; readonly emitted: string }>, entry: string): string {
    const item = this.functionOf(main.code);
    const rendering = { types: this.types, annotate: this.annotate };
    const host = runtime === undefined && this.hostCaps.length === 0 ? "" : hostRuntime(this.annotate);
    const bundle = this.hostCaps.length === 0 ? "" : hostBundle({ item, caps: this.hostCaps }, rendering);
    const external = new Set(this.hostCaps.map(({ key }) => key));
    return `${host}${bundle}\n${hostEntry({ emitted: main.emitted, entry, item, runtime, external }, rendering)}`;
  }

  private runtime(): readonly string[] {
    return [
      ...this.plan.bouncing ? [bounceRuntime(this.annotate)] : [],
      ...this.usesCatch || this.flow.checks || this.values.adaptsAbort || this.usesEscape || [...this.functions.values()].some((item) => item.aborts) ? [abortRuntime(this.annotate, this.usesEscape)] : [],
      ...this.usesCatch ? [catchRuntime(this.annotate)] : [],
      ...this.usesEmpty ? [emptyRuntime(this.annotate)] : [],
      ...this.usesSwitch ? [matchRuntime(this.annotate)] : [],
      ...this.usesKey ? [keyRuntime(this.annotate)] : [],
    ];
  }

  // An exported function runs a bounce before it hands its result to the host, and throws an abort there: no catch takes it.
  private exported(name: string, code: string, index: number): { readonly name: string; readonly code: string; readonly emitted: string; readonly wrapper: string } {
    const item = this.functionOf(code);
    const escapes = item.aborts || returnsAbort(item.body);
    if (!this.plan.mayBounce.has(code) && !escapes) {return { name, code, emitted: this.code(code), wrapper: "" };}
    this.usesEscape ||= escapes;
    return { name, code, emitted: `$ltir_export_${index}`, wrapper: this.wrapper(item, index) };
  }

  private wrapper(item: Readonly<LipirFunction>, index: number): string {
    const parameters = this.types.parameters(item, this.annotate).join(", ");
    const generic = this.annotate(() => arrowGenerics(item.typeParameters));
    const called = `${this.code(item.name)}${this.annotate(() => generics(item.typeParameters))}(${signatureOf(item).parameters.join(", ")})`;
    const run = this.plan.mayBounce.has(item.name) ? `$ltir_run(${called})` : called;
    return `const $ltir_export_${index} = ${generic}(${parameters}) => ${item.aborts || returnsAbort(item.body) ? `$ltir_escape(${run})` : run};\n`;
  }

  private callee(expr: Call): string {
    const types = this.annotate(() => argumentsOf(expr.typeArguments.map((type) => this.types.type(type))));
    const code = expr.kind === "call" ? this.code(expr.callee) : `(${this.expr(expr.callee)})`;
    return `${code}${types}`;
  }

  private called(expr: Call): string {
    return `${this.callee(expr)}(${this.operands(expr)})`;
  }

  private operands(expr: Call): string {
    const call = this.values.call(expr);
    return [`() => (${this.expr(expr.evidence, call.evidence)})`, this.list(expr.arguments, call.parameters)].filter((part) => part !== "").join(", ");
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
      this.functionName = item.name; this.cast = item.aborts ? "" : this.annotate(() => " as never"); this.values.begin(item);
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
    return expr.environment === undefined ? code : `${code}.bind(undefined, ${this.list(expr.environment, this.values.environment(expr))})`;
  }

  // The environment comes first, so a closure binds it; the evidence thunk is forced only when the body reads it.
  // A member of a group is emitted with its group.
  private function(item: Readonly<LipirFunction>): string {
    if (this.plan.groups.has(item.name)) {return "";}
    const { forced } = signatureOf(item);
    const parameters = this.types.parameters(item, this.annotate).join(", ");
    const generic = this.annotate(() => arrowGenerics(item.typeParameters));
    const result = this.annotate(() => `: ${this.types.result(item.result, this.plan.mayBounce.has(item.name), item.aborts)}`);
    this.functionName = item.name; this.cast = item.aborts ? "" : this.annotate(() => " as never"); this.values.begin(item);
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

  private list(items: readonly Expr[], expected: readonly Type[]): string {
    return items.map((item, index) => this.expr(item, expected[index])).join(", ");
  }

  private stmts(stmts: readonly Stmt[]): string {
    return stmts.map((stmt) => this.stmt(stmt)).filter((code) => code !== "").join(" ");
  }

  private fill(hole: Expr, expr: Expr): string {
    const type = this.values.of(hole);
    const value = this.expr(expr, type.kind === "hole" ? type.value : undefined);
    if (hole.kind === "hole") {
      const tag = hole.tag ?? this.values.held(hole.cell);
      const cell = this.expr(hole.cell);
      return `${this.types.layout.item(tag === undefined ? cell : this.annotate(() => `(${cell} as any)`) || cell, tag, hole.index)} = ${value};`;
    }
    const held = this.expr(hole);
    return `${held}[0][${held}[1]] = ${value};`;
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

