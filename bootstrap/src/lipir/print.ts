import type { Binder, CapDeclaration, Expr, LipirFunction, Pattern, Program, Stmt, Type, TypeDeclaration } from "#src/lipir/syntax.ts";
import type { Cases } from "#src/syntax.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { dispatch } from "#src/syntax.ts";
import { toLipir } from "#src/lipir/lipir.ts";
import { typeText } from "#src/lipir/type-text.ts";

// The `.lipir` text form, for reading a projection (lipir.typ 사람용 표현). It has no parser.

const indentUnit = "  ";

const tag = (value: string): string => `\`${value}\``;

const pattern = (item: Pattern): string => {
  if (item.kind === "bind") {return `${item.name}: ${typeText(item.type)}`;}
  if (item.kind === "tag") {return tag(item.value);}
  return item.kind === "int" ? item.value : `(${item.items.map((part) => pattern(part)).join(", ")})`;
};

const indent = (depth: number): string => indentUnit.repeat(depth);
const typeArguments = (types: readonly Type[]): string => types.length === 0 ? "" : `[${types.map((type) => typeText(type)).join(", ")}]`;
const binder = ({ name, type }: Readonly<Binder>): string => `${name}: ${typeText(type)}`;
const parameterList = (parameters: readonly string[]): string => parameters.length === 0 ? "" : `[${parameters.join(", ")}]`;
const typeDeclaration = (item: Readonly<TypeDeclaration>): string => `type ${item.name}${parameterList(item.parameters)} = ${typeText(item.body)}\n`;
const capDeclaration = (item: Readonly<CapDeclaration>): string => `cap ${item.name}${parameterList(item.parameters)} { ${item.operations.map(({ key, type }) => `${tag(key)}: ${typeText(type)}`).join(", ")} }\n`;

// Expressions and statements print recursively through their case tables, so the tables and the methods that dispatch
// To them live together.
// What an abort passing a call or a catch drops: `owing x, y`.
const owing = (owed: readonly string[] | undefined): string => owed === undefined ? "" : ` owing ${owed.join(", ")}`;

// A frame cell: `new[T] v local`.
const framed = (local: boolean | undefined): string => local === true ? " local" : "";

class LipirPrinter {
  private readonly exprCases: Cases<Expr, string> = {
    var: (item) => item.name,
    given: (item) => `platform.${tag(item.key)}`,
    tag: (item) => tag(item.value),
    int: (item) => `${item.value}${item.type}`,
    float: (item) => `${item.value}${item.type}`,
    record: (item) => `(${this.list(item.items)})`,
    keyed: (item) => `{ ${item.entries.map(({ key, value }) => `${tag(key)}: ${this.expr(value)}`).join(", ")} }${framed(item.local)}`,
    field: (item) => `${this.operand(item.record)}.${item.index}`,
    slot: (item) => `${this.operand(item.record)}.${tag(item.key)}`,
    new: (item) => `new[${typeText(item.type)}] ${this.expr(item.value)}${item.reuse === undefined ? "" : ` reusing ${this.expr(item.reuse)}`}${this.from(item.alloc)}${framed(item.local)}`,
    empty: () => "_",
    load: (item) => `*${this.expr(item.cell)}`,
    unroll: (item) => `unroll ${this.expr(item.cell)}`,
    hole: (item) => `&${this.operand(item.cell)}.${item.index}`,
    closure: (item) => `${item.code}${typeArguments(item.typeArguments ?? [])}${item.environment === undefined ? "" : `{${this.list(item.environment)}}`}${this.from(item.alloc)}${framed(item.local)}`,
    call: (item) => this.call(item.callee, item),
    callRef: (item) => this.call(`ref ${this.expr(item.callee)}`, item),
  };

  private readonly stmtCases: Cases<Stmt, (depth: number) => string> = {
    let: (item) => () => `let ${item.name}: ${typeText(item.type)}${item.value === undefined ? "" : ` = ${this.expr(item.value)}`};`,
    assign: (item) => () => `${item.name} = ${this.expr(item.value)};`,
    expr: (item) => () => `${this.expr(item.value)};`,
    dup: (item) => () => `dup ${this.expr(item.value)};`,
    drop: (item) => () => `drop ${this.expr(item.value)};`,
    dropReuse: (item) => () => `let ${item.token} = drop_reuse ${this.expr(item.value)};`,
    unrollReuse: (item) => () => `let ${item.name}: ${typeText(item.type)} = unroll ${this.expr(item.cell)} reuse ${item.token};`,
    fill: (item) => () => `fill ${this.expr(item.hole)} with ${this.expr(item.value)};`,
    parts: (item) => () => `let ${pattern(item.pattern)} = ${item.reads === true ? "read " : ""}${this.expr(item.value)};`,
    switch: (item) => (depth) => `${item.reads === true ? "switch read" : "switch"} ${this.expr(item.value)} {\n${item.cases.map(({ pattern: test, body }) => `${indent(depth + 1)}case ${pattern(test)} => ${this.braced(body, depth + 1)}\n`).join("")}${indent(depth)}}`,
    loop: (item) => (depth) => `loop ${item.label} ${this.braced(item.body, depth)}`,
    break: (item) => () => `break ${item.label};`,
    continue: (item) => () => `continue ${item.label};`,
    return: (item) => () => `return ${this.expr(item.value)};`,
    tailcall: (item) => () => `tail ${this.expr(item.value)};`,
    catch: (item) => (depth) => `catch ${item.boundary}: ${typeText(item.type)}${owing(item.owed)} ${this.braced(item.body, depth)} on ${item.caught} => ${this.braced(item.handler, depth)}`,
    abort: (item) => () => `abort ${this.expr(item.boundary)} ${this.expr(item.value)};`,
  };

  public program(program: Readonly<Program>): string {
    return [...program.types.map((item) => typeDeclaration(item)), ...program.caps.map((item) => capDeclaration(item)), ...program.functions.map((item) => this.function(item))].join("\n");
  }

  private function(item: Readonly<LipirFunction>): string {
    const environment = item.environment === undefined ? "" : `{${item.environment.map((free) => binder(free)).join(", ")}}`;
    const parameters = item.parameters.length === 0 ? "" : `; ${item.parameters.map((parameter) => binder(parameter)).join(", ")}`;
    const head = `fn${item.aborts ? "!" : ""} ${item.name}${item.typeParameters.length === 0 ? "" : `[${item.typeParameters.join(", ")}]`}${environment}`;
    return `${head}(${binder(item.evidence)}${parameters}) -> ${typeText(item.result)} ${this.braced(item.body, 0)}\n`;
  }

  private expr(item: Expr): string {
    return dispatch(item, this.exprCases);
  }

  private list(items: readonly Expr[]): string {
    return items.map((item) => this.expr(item)).join(", ");
  }

  // A load, unroll or new read through a field is parenthesized: `(*c).0`.
  private operand(item: Expr): string {
    return item.kind === "load" || item.kind === "unroll" || item.kind === "new" ? `(${this.expr(item)})` : this.expr(item);
  }

  // The Alloc a cell is built from: `new[T] v in a`.
  private from(alloc: Expr | undefined): string {
    return alloc === undefined ? "" : ` in ${this.expr(alloc)}`;
  }

  private call(head: string, item: Extract<Expr, { readonly kind: "call" | "callRef" }>): string {
    const { evidence } = item;
    const shown = evidence.kind === "keyed" && evidence.entries.length === 0 ? "" : `{${this.expr(evidence)}}`;
    return `${item.aborts ? "call!" : "call"} ${head}${typeArguments(item.typeArguments)}${shown}(${item.arguments.map((argument, at) => `${item.read?.includes(at) === true ? "read " : ""}${this.expr(argument)}`).join(", ")})${owing(item.owed)}`;
  }

  private braced(body: readonly Stmt[], depth: number): string {
    return `{\n${body.map((item) => `${indent(depth + 1)}${dispatch(item, this.stmtCases)(depth + 1)}\n`).join("")}${indent(depth)}}`;
  }
}

const printer = new LipirPrinter();

/**
 * Prints a LIPIR program.
 * @param {Program} program The program.
 * @returns {string} Its text.
 */
export const print = (program: Readonly<Program>): string => printer.program(program);

/**
 * Projects a checked LTIR program and prints the LIPIR it becomes.
 * @param {TypedProgram} program The checked program.
 * @returns {string} The LIPIR text.
 */
export const printProjection = (program: TypedProgram): string => print(toLipir(program));
