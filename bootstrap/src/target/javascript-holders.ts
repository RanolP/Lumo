import type { Expr, LipirFunction, Program, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import type { Call } from "#src/target/javascript-control.ts";
import { JavaScriptCounts } from "#src/target/javascript-counts.ts";
import { JavaScriptGiven } from "#src/target/javascript-given.ts";
import type { JavaScriptLayout } from "#src/target/javascript-layout.ts";
import type { JavaScriptValues } from "#src/target/javascript-values.ts";
import { bindings } from "#src/target/javascript-patterns.ts";
import { declared } from "#src/lipir/types.ts";
import { local } from "#src/target/javascript-types.ts";

// Who holds each value of the function being emitted, and the counts that says (lipir.typ JS 쥔 사람 세기). A variable holds its
// Value, or only names one something else holds, as C's do (c-function.ts): evidence, an environment, a function value the
// Function was lent, and what is read out of one of those.

interface Settings {
  readonly annotate: Annotation;
  readonly layout: Readonly<JavaScriptLayout>;
  readonly values: Readonly<JavaScriptValues>;
  readonly code: (expr: Expr, expected?: Type) => string;
}

class JavaScriptHolders {
  public readonly counts: Readonly<JavaScriptCounts>;
  private readonly settings: Settings;
  private lent = new Set<string>();
  // The drops of the function values the function was lent.
  private exits = "";
  private taken = 0;
  // The value of an expression kept in a place that drops what it holds (c-values.ts).
  public readonly storing = (expr: Expr, expected?: Type): string => this.take(expr, expected, true);

  public constructor(program: Readonly<Program>, settings: Readonly<Settings>) {
    this.settings = settings;
    this.counts = new JavaScriptCounts(program, { declarations: declared(program), layout: settings.layout, annotate: settings.annotate });
  }

  public begin(item: Readonly<LipirFunction>): void {
    const functions = item.parameters.filter(({ borrowed }) => borrowed === true);
    this.lent = new Set([item.evidence, ...item.environment ?? [], ...functions].map(({ name }) => name));
    this.exits = functions.flatMap(({ name, type }) => {
      const drop = this.counts.lent(type) ? undefined : this.counts.drop(type);
      return drop === undefined ? [] : [`${drop}(${local(name)});`];
    }).join(" ");
  }

  // Names a variable that holds nothing itself.
  public lend(name: string): void { this.lent.add(name); }

  // Names a variable, which holds its value unless that is lent too.
  public bind(name: string, value: Expr | undefined): void {
    if (value !== undefined && !this.owned(value)) { this.lend(name); }
  }

  // Whether an expression gives a value its reader holds, or only lends one something else holds (c-call.ts).
  public owned(expr: Expr): boolean {
    if (expr.kind === "var") { return !this.lent.has(expr.name); }
    if (expr.kind === "field") { return expr.record.kind !== "var" && this.owned(expr.record); }
    return expr.kind !== "slot" && expr.kind !== "load";
  }

  // A value the code keeps: one it is only lent has another holder from here on. A cap is counted only where it is stored.
  public take(expr: Expr, expected?: Type, stored = false): string {
    const { values } = this.settings;
    const code = this.settings.code(expr, expected);
    if (this.owned(expr)) { return code; }
    const type = values.of(expr);
    return !stored && this.counts.lent(type) ? code : this.counts.value(code, type);
  }

  // The dup of a value the code holds. One it is only lent is its holder's to count.
  public dup(value: Expr): string { return this.counting(this.counts.dup(this.settings.values.of(value)), value); }

  public drop(value: Expr): string { return this.counting(this.counts.drop(this.settings.values.of(value)), value); }

  // What a switch takes apart: its binds own the parts, unless it only reads the value.
  public subject(stmt: Extract<Stmt, { readonly kind: "parts" | "switch" }>): string {
    return stmt.reads === true ? this.settings.code(stmt.value) : this.storing(stmt.value);
  }

  // A value taken apart for the rest of the block.
  public parts(stmt: Extract<Stmt, { readonly kind: "parts" }>): string {
    const { layout, values } = this.settings;
    const named = stmt.value.kind === "var";
    const subject = named ? this.settings.code(stmt.value) : `$ltir_parts_${this.taken}`;
    this.taken += 1;
    const counted = stmt.reads !== true && !this.owned(stmt.value) ? `${this.subject(stmt)}; ` : "";
    const head = named ? counted : `const ${subject} = ${this.subject(stmt)}; `;
    return `${head}${bindings(stmt.pattern, { value: subject, type: values.of(stmt.value) }, layout).join(" ")}`;
  }

  // What a cell holds, taken out of it.
  public unrolled(cell: Expr, payload: Type): string {
    return this.counts.unrolled(this.settings.code(cell), payload, this.owned(cell));
  }

  // Every way out of the function drops the function values it was lent (c-frame.ts, exit).
  public leaving(code: string): string {
    if (this.exits === "" || !code.startsWith("return ")) { return code; }
    return `{ const $ltir_out = ${code.slice("return ".length)} ${this.exits} return $ltir_out; }`;
  }

  // A function value a tail call runs may be one the function was lent, so nothing is dropped before it.
  public leavingTail(expr: Call, code: string): string {
    if (this.exits === "" || expr.kind === "callRef" && !JavaScriptGiven.performs(expr)) { return code; }
    return code.startsWith("return ") ? this.leaving(code) : code.replace(/ continue (?<label>[$\w]+); \}$/u, ` ${this.exits} continue $<label>; }`);
  }

  // The drops of the variables an abort's way out owes, some of which may not have a value yet.
  public dropping(owed: readonly string[]): string {
    const { values } = this.settings;
    return owed.flatMap((name) => {
      const type = values.local(name);
      const drop = this.lent.has(name) || this.counts.lent(type) ? undefined : this.counts.drop(type);
      return drop === undefined ? [] : [`if (${local(name)} !== undefined) { ${drop}(${local(name)}); }`];
    }).join(" ");
  }

  // A call of a function value, which gives the value up after when the caller held it. `run` is the call, of the value
  // Or of the name that holds it.
  public ending(expr: Extract<Call, { readonly kind: "callRef" }>, run: (callee?: string) => string): string {
    if (!this.counts.closures || JavaScriptGiven.performs(expr) || !this.owned(expr.callee)) { return run(); }
    const callee = this.settings.code(expr.callee);
    if (expr.callee.kind === "var") { return `$ltir_after(${run()}, $ltir_Count.dropClosure(${callee}))`; }
    return `(($ltir_f${this.settings.annotate(() => ": any")}) => $ltir_after(${run("$ltir_f")}, $ltir_Count.dropClosure($ltir_f)))(${callee})`;
  }

  // What an operation that reads an array it was given for good gives, which drops the array after. An element it read out
  // Of the array has the array as a holder too.
  public read(expr: Call, code: string): string {
    const { values } = this.settings;
    const given = JavaScriptGiven.loads(expr) ? this.counts.value(code, values.of(expr)) : code;
    const array = expr.arguments.at(0);
    if (array?.kind !== "var" || expr.read?.includes(0) === true || !this.owned(array)) { return given; }
    const drop = this.counts.drop(values.of(array));
    return drop === undefined ? given : `$ltir_after(${given}, ${drop}(${this.settings.code(array)}))`;
  }

  private counting(count: string | undefined, value: Expr): string {
    return count === undefined || !this.owned(value) || this.counts.lent(this.settings.values.of(value)) ? "" : `${count}(${this.settings.code(value)});`;
  }
}

export { JavaScriptHolders };
