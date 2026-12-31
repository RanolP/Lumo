import type { Annotation, JavaScriptTypes } from "#src/target/javascript-types.ts";
import type { Expr, Type } from "#src/lipir/syntax.ts";
import { givenOperation, isGiven } from "#src/lipir/given.ts";
import type { Given } from "#src/lipir/given.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { representsAsNumber } from "#src/types/integers.ts";
import { runtimeSource } from "#src/target/javascript-runtime-source.ts";

// The caps the platform gives a linked module (lipir.typ 정적 연결), each a constant of the module, so that a call of one
// Of its operations names the function it runs. The caps the host starts main with are the exception: main may be started
// Again, so they are read where they are used.

interface Settings {
  readonly annotate: Annotation;
  readonly types: Readonly<JavaScriptTypes>;
  readonly pointerWidth: PointerWidth;
  readonly supplied: Readonly<ReadonlySet<string>>;
  readonly external: Readonly<ReadonlySet<string>>;
}

type Kind = "bytes" | "number" | "bigint" | "value";

export class JavaScriptGiven {
  private readonly settings: Settings;
  // The code of each constant, by its name.
  private readonly constants = new Map<string, string>();
  private readonly names = new Map<string, string>();
  // Whether the module reads a cap the host starts main with.
  public started = false;

  public constructor(settings: Readonly<Settings>) {
    this.settings = settings;
  }

  // Whether a call performs an operation of the platform's.
  public static performs(expr: Expr): boolean {
    return givenOperation(expr) !== undefined;
  }

  // The cap as a value.
  public value(given: Readonly<Given>): string {
    const { supplied, external } = this.settings;
    if (given.type.kind === "cap" && given.type.name === "Layout") {return this.typed(this.layout(given.type.args.at(0)), given.type);}
    const key = JSON.stringify(given.key);
    const type = this.type(given.type);
    if (supplied.has(given.key) || external.has(given.key)) {return this.constant("platform", { type, code: this.typed(`${supplied.has(given.key) ? "supplied" : "externs"}[${key}]`, given.type) });}
    this.started = true;
    return this.typed(`$ltir_started[${key}]`, given.type);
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

  // Regions of bytes, of numbers, of bigints and of other values are each read by code of their own, so an engine sees
  // One kind of element at each place.
  private layout(element: Type | undefined): string {
    const kind = this.kind(element);
    const name = `$ltir_layout_${kind}`;
    if (!this.constants.has(name)) {this.constants.set(name, ` = ${runtimeSource(this.settings.annotate).layout}(${kind === "bytes"})`);}
    return name;
  }

  private kind(element: Type | undefined): Kind {
    if (element?.kind === "float") {return "number";}
    if (element?.kind !== "int") {return "value";}
    if (element.name === "u8") {return "bytes";}
    return representsAsNumber(element.name, this.settings.pointerWidth) ? "number" : "bigint";
  }
}
