import type { Annotation, JavaScriptTypes } from "#src/target/javascript-types.ts";
import type { Expr, Type } from "#src/lipir/syntax.ts";
import { givenOperation, isGiven } from "#src/lipir/given.ts";
import type { Given } from "#src/lipir/given.ts";
import type { JavaScriptCounts } from "#src/target/javascript-counts.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { representsAsNumber } from "#src/types/integers.ts";
import { runtimeSource } from "#src/target/javascript-runtime-source.ts";

// The caps the platform gives a linked module (lipir.typ 정적 연결), each a constant of the module, so that a call of one
// Of its operations names the function it runs.

interface Settings {
  readonly annotate: Annotation;
  readonly types: Readonly<JavaScriptTypes>;
  readonly pointerWidth: PointerWidth;
  readonly supplied: Readonly<ReadonlySet<string>>;
  readonly counts: Readonly<JavaScriptCounts>;
}

type Kind = "number" | "bigint" | "value";

// The operations that are one step of JavaScript, by their caps.
const inlined: ReadonlySet<string> = new Set(["Array.len", "Array.load", "ByteArray.len", "ByteArray.load"]);

export class JavaScriptGiven {
  private readonly settings: Settings;
  // The code of each constant, by its name.
  private readonly constants = new Map<string, string>();
  private readonly names = new Map<string, string>();

  public constructor(settings: Readonly<Settings>) {
    this.settings = settings;
  }

  // Whether a call performs an operation of the platform's.
  public static performs(expr: Expr): boolean {
    return givenOperation(expr) !== undefined;
  }

  // Whether a call of the platform's reads an element out of a Vec, which goes on holding it. Called as a value, the
  // Operation counts both itself (runtime/arrays.ts).
  public static loads(expr: Expr): boolean {
    const performed = givenOperation(expr);
    return performed?.operation === "load" && performed.cap.type.kind === "cap" && performed.cap.type.name === "Array";
  }

  // The cap as a value.
  public value(given: Readonly<Given>): string {
    if (given.type.kind === "cap" && given.type.name === "Array") {return this.typed(this.array(given.type.args.at(0)), given.type);}
    if (given.type.kind === "cap" && given.type.name === "ByteArray") {return this.typed(this.bytes(), given.type);}
    const from = this.settings.supplied.has(given.key) ? "supplied" : "externs";
    return this.constant("platform", { type: this.type(given.type), code: this.typed(`${from}[${JSON.stringify(given.key)}]`, given.type) });
  }

  // The evidence thunk of a call, a constant when all it hands over is the platform's.
  public thunk({ evidence }: Readonly<Extract<Expr, { readonly kind: "call" | "callRef" }>>, record: string, type: Type): string {
    const code = `() => (${record})`;
    if (evidence.kind !== "keyed" || !evidence.entries.every(({ value }) => isGiven(value))) {return code;}
    return this.constant("evidence_of_platform", { type: `() => ${this.type(type)}`, code });
  }

  // They read the caps the module supplies, and nothing runs before the module is set up.
  public definitions(): string {
    return [...this.constants].map(([name, code]: readonly [string, string]) => `const ${name}${code};\n`).join("");
  }

  // An operation of the platform's that is one step of JavaScript, written where it is performed.
  public inline(expr: Expr, operands: () => readonly string[]): string | undefined {
    const performed = givenOperation(expr);
    if (performed?.cap.type.kind !== "cap" || !inlined.has(`${performed.cap.type.name}.${performed.operation}`)) {return undefined;}
    const [array = "", at = ""] = operands();
    const items = /^[\w$]+$/u.test(array) ? array : `(${array})`;
    if (performed.operation === "len") {return this.wide ? `BigInt(${items}.length)` : `${items}.length`;}
    return `${items}[${this.wide ? `Number(${at})` : at}]`;
  }

  private get wide(): boolean { return !representsAsNumber("usize", this.settings.pointerWidth); }

  private type(type: Type): string {
    return this.settings.annotate(() => this.settings.types.type(type));
  }

  private typed(code: string, type: Type): string {
    return `(${code}${this.settings.annotate(() => ` as unknown as ${this.type(type)}`)})`;
  }

  private constant(kind: string, { type, code }: { readonly type: string; readonly code: string }): string {
    const text = `${this.settings.annotate(() => `: ${type}`)} = ${code}`;
    const name = this.names.get(text) ?? `$ltir_${kind}_${this.names.size}`;
    this.names.set(text, name);
    this.constants.set(name, text);
    return name;
  }

  private bytes(): string {
    const name = "$ltir_bytes_of";
    if (!this.constants.has(name)) {this.constants.set(name, ` = ${runtimeSource(this.settings.annotate).bytes}(${String(this.wide)})`);}
    return name;
  }

  // Arrays of numbers, of bigints and of other values are each read by code of their own, so an engine sees one kind of
  // Element at each place.
  private array(element: Type | undefined): string {
    const kind = this.kind(element);
    const counts = kind === "value" ? this.settings.counts.elements(element) : "";
    const code = ` = ${runtimeSource(this.settings.annotate).array}(${[String(this.wide), ...counts === "" ? [] : [counts]].join(", ")})`;
    const name = counts === "" ? `$ltir_array_${kind}` : this.names.get(code) ?? `$ltir_array_${this.names.size}`;
    this.names.set(code, name);
    this.constants.set(name, code);
    return name;
  }

  private kind(element: Type | undefined): Kind {
    if (element?.kind === "float") {return "number";}
    if (element?.kind !== "int") {return "value";}
    return representsAsNumber(element.name, this.settings.pointerWidth) ? "number" : "bigint";
  }
}
