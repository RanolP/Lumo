import { JavaScriptLayout, headTag } from "#src/target/javascript-layout.ts";
import type { Program, Type } from "#src/lipir/syntax.ts";
import { countRuntime, shareRuntime } from "#src/target/javascript-count-runtime.ts";
import { expand, orderedKeyedEntries, unfold } from "#src/lipir/types.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import type { Declared } from "#src/lipir/types.ts";

// How many hold a value (lipir.typ JS 쥔 사람 세기). JavaScript frees memory itself, so the only thing that asks for a count
// Is a write to a Vec, which writes in place when nothing else holds the array. So a dup or a drop of a value that holds no
// Vec is no code at all, and the rest count as C does: each array and each cell that may hold one has a count, and a
// Record counts what it holds. A value without a count has one holder, so making one costs nothing.
// A drop may be left out, which costs a copy later; a dup may not. What only a type parameter's value says is not known
// Here, so a dup of one gives what it holds a holder that never drops it.

// One holder more, one less, and JavaScript as a holder, which never says when it lets go.
type Act = "dup" | "drop" | "held";
type Of<Kind extends Type["kind"]> = Extract<Type, { readonly kind: Kind }>;

// The types whose values hold no other value, and those that hold function values.
const plain: ReadonlySet<Type["kind"]> = new Set(["boundary", "builtin", "float", "hole", "int", "never", "tag", "token"]);
const closing: ReadonlySet<Type["kind"]> = new Set(["cap", "fn", "forall", "keyed"]);
const counted = "$ltir_value";
// How deep a drop of a last holder goes into what it held; past it the rest keeps its counts.
const deepest = 200;
// The code that drops an array or a cell, and with its last holder what it held, which `inner` drops.
const last = (inner: string | undefined): string => inner === undefined ? `$ltir_Count.last(${counted});` : `if ($ltir_Count.last(${counted}) && $ltir_depth < ${deepest}) { $ltir_depth += 1; ${inner} $ltir_depth -= 1; }`;

interface Settings { readonly declarations: Declared; readonly layout: Readonly<JavaScriptLayout>; readonly annotate: Annotation }

class JavaScriptCounts {
  private readonly program: Readonly<Program>;
  private readonly settings: Settings;
  // The functions that count a value of each type: none where it holds nothing that counts.
  private readonly made = new Map<string, { readonly name: string | undefined; readonly code: string }>();
  // Whether some function value closes over what has a count, so that function values end what they close over.
  public readonly closures: boolean;

  public constructor(program: Readonly<Program>, settings: Readonly<Settings>) {
    this.program = program;
    this.settings = settings;
    this.closures = false;
    this.closures = program.functions.some(({ environment = [] }) => environment.some(({ type }) => this.holds(type) && this.expanded(type).kind !== "var"));
  }

  // Whether a value of the type is a cap or evidence, which only what stores it counts, as in C.
  public lent(type: Type): boolean {
    const { kind } = this.expanded(type);
    return kind === "cap" || kind === "keyed";
  }

  // The function that gives a value of the type one holder more, and gives it back; undefined when nothing asks.
  public dup(type: Type): string | undefined { return this.act("dup", type); }

  // The function that takes one holder away.
  public drop(type: Type): string | undefined { return this.act("drop", type); }

  // The value `code` gives, with one holder more.
  public value(code: string, type: Type): string {
    const dup = this.dup(type);
    return dup === undefined ? code : `${dup}(${code})`;
  }

  // The value `code` gives, which JavaScript holds from here on and may not write an array of. JavaScript chose what a
  // Type parameter of an export is, so a value of one came from there.
  public held(code: string, type: Type): string {
    const held = this.expanded(type).kind === "var" ? undefined : this.act("held", type);
    return held === undefined ? code : `${held}(${code})`;
  }

  // What a cell holds, taken out of it: out of one that others hold too, its parts have one holder more.
  public unrolled(code: string, payload: Type, owned: boolean): string {
    const dup = this.dup(payload);
    if (dup === undefined) { return code; }
    return owned ? `$ltir_unroll(${code}, ${dup})` : `${dup}(${code})`;
  }

  // The functions that count a Vec's elements when a write copies them or a drop ends them, as its Array takes them.
  public elements(element: Type | undefined): string {
    if (element === undefined) { return "$ltir_share"; }
    const [dup, drop] = [this.dup(element), this.drop(element)];
    return dup === undefined ? "" : [dup, ...drop === undefined ? [] : [drop]].join(", ");
  }

  // A function value that ends what it closes over when its last holder drops it, or the value alone when that has no count.
  public closure(code: string, environment: readonly Type[], values: readonly string[]): string {
    const drops = environment.map((type) => this.drop(type));
    if (!this.closures || drops.every((drop) => drop === undefined)) { return `${code}.bind(undefined, ${values.join(", ")})`; }
    const names = values.map((_value, at) => `$ltir_e${at}`);
    const parameters = names.map((name) => `${name}${this.settings.annotate(() => ": any")}`).join(", ");
    const ends = drops.flatMap((drop, at) => drop === undefined ? [] : [`${drop}(${names[at]});`]).join(" ");
    return `((${parameters}) => $ltir_Count.closure(${code}.bind(undefined, ${names.join(", ")}), () => { ${ends} }))(${values.join(", ")})`;
  }

  // The counts a module's `code` uses.
  public definitions(code: string): readonly string[] {
    const functions = [...this.made.values()].map((made) => made.code).join("");
    const shares = [code, functions].some((text) => text.includes("$ltir_share"));
    if (!shares && !code.includes("$ltir_Count")) { return []; }
    const { annotate } = this.settings;
    return [countRuntime(annotate), functions, ...shares ? [shareRuntime(annotate), ...this.program.types.map(({ body }) => this.sharing(body))] : []].filter((text) => text !== "");
  }

  private expanded(type: Type): Type { return expand(this.settings.declarations, type); }

  // Whether a value of the type may hold a Vec, through cells too.
  private holds(type: Type, seen: Readonly<Set<string>> = new Set<string>()): boolean {
    const key = JSON.stringify(type);
    if (seen.has(key)) { return false; }
    seen.add(key);
    const expanded = this.expanded(type);
    if (expanded.kind === "cell") { return this.holds(unfold(expanded), seen); }
    if (expanded.kind === "record" || expanded.kind === "union") { return expanded.items.some((item) => this.holds(item, seen)); }
    return expanded.kind === "var" || JavaScriptLayout.isVec(expanded) || this.closures && closing.has(expanded.kind);
  }

  // The name of the function that does the act to a value of the type, or undefined when it would do nothing.
  private act(act: Act, type: Type): string | undefined {
    const expanded = this.expanded(type);
    if (expanded.kind === "var") { return act === "dup" ? "$ltir_share" : undefined; }
    return this.counts(act, expanded) ? this.counter(act, expanded) : undefined;
  }

  // Whether the act may do something to a value of the type. Evidence lives in a frame, which drops nothing.
  private counts(act: Act, type: Type): boolean {
    if (type.kind === "named" || type.kind === "cell") { return this.holds(type); }
    return !plain.has(type.kind) && (this.closures || !closing.has(type.kind)) && (type.kind !== "keyed" || act !== "drop");
  }

  private counter(act: Act, type: Type): string | undefined {
    if (type.kind === "fn" || type.kind === "forall") { return `$ltir_Count.${act}Closure`; }
    const one = type.kind === "named" || type.kind === "cell";
    if (!one || act === "drop") { return this.defined(act, type); }
    return `$ltir_Count.${act === "held" && type.kind === "named" ? "frozen" : act}`;
  }

  private defined(act: Act, type: Type): string | undefined {
    const key = `${act} ${JSON.stringify(type)}`;
    return this.made.has(key) ? this.made.get(key)?.name : this.define(key, act, type);
  }

  private define(key: string, act: Act, type: Type): string | undefined {
    const name = `$ltir_${act}_${this.made.size}`;
    // Reserve the name before the parts, which may hold the type again.
    this.made.set(key, { name, code: "" });
    const body = this.body(act, type);
    const any = this.settings.annotate(() => ": any");
    const made = body === "" ? { name: undefined, code: "" } : { name, code: `function ${name}(${counted}${any})${any} { ${body} return ${counted}; }\n` };
    this.made.set(key, made);
    return made.name;
  }

  private body(act: Act, type: Type): string {
    if (type.kind === "named") {
      const element = JavaScriptLayout.element(type);
      const inner = element === undefined ? undefined : this.act(act, element);
      return last(inner === undefined ? undefined : `for (const item of ${counted}) { ${inner}(item); }`);
    }
    if (type.kind === "cell") {
      const inner = this.act(act, unfold(type));
      return last(inner === undefined ? undefined : `${inner}(${counted});`);
    }
    if (type.kind === "keyed") { return this.entries(act, type); }
    return type.kind === "cap" ? this.operations(act, type) : this.parts(type, (item) => this.act(act, item), counted);
  }

  private operations(act: Act, { name }: Of<"cap">): string {
    return (this.settings.declarations.caps.get(name)?.operations ?? []).map(({ key }) => `$ltir_Count.${act}Closure(${counted}?.[${JSON.stringify(key)}]);`).join(" ");
  }

  // The act on each entry of a keyed record: evidence holds its own in order, without their keys.
  private entries(act: Act, { entries, evidence }: Of<"keyed">): string {
    const held = evidence === true ? orderedKeyedEntries(entries) : entries;
    return held.flatMap(({ key, type }, at) => {
      const inner = this.act(act, type);
      return inner === undefined ? [] : [`${inner}(${counted}[${JSON.stringify(evidence === true ? String(at) : key)}]);`];
    }).join(" ");
  }

  // A call of `each`'s function on each part of a record, or of the alternative of a union that the value is.
  private parts(type: Type, each: (item: Type) => string | undefined, value: string): string {
    const { layout } = this.settings;
    const all = this.alternatives(type);
    return all.flatMap((record) => {
      if (record.kind !== "record") { return []; }
      const tag = headTag(record);
      const calls = record.items.flatMap((item, index) => {
        const inner = index === 0 && tag !== undefined ? undefined : each(item);
        return inner === undefined ? [] : [`${inner}(${layout.item(value, tag, index)});`];
      }).join(" ");
      if (calls === "" || all.length === 1) { return calls === "" ? [] : [calls]; }
      const first = record.items.at(0);
      const test = first?.kind === "tag" ? layout.holds(value, first.value, record.items.length) : `Array.isArray(${value})`;
      return [`if (${test}) { ${calls} }`];
    }).join(" ");
  }

  private alternatives(type: Type): readonly Type[] {
    const expanded = this.expanded(type);
    return expanded.kind === "union" ? expanded.items.flatMap((item) => this.alternatives(item)) : [expanded];
  }

  // The dup of a declared type's values for code that does not know the type, on their class.
  private sharing(body: Type): string {
    const { layout } = this.settings;
    const tag = this.alternatives(body.kind === "cell" ? unfold(body) : body).map((item) => headTag(item)).find((item) => item !== undefined);
    const shared = body.kind === "cell" ? "$ltir_Count.held(this);" : this.parts(body, (item) => this.dup(item) === undefined ? undefined : "$ltir_share", "this");
    if (tag === undefined || shared === "" || !this.holds(body)) { return ""; }
    return `Object.defineProperty(${layout.classOf(tag)}.prototype, "$ltir_share", { value() { ${shared} } });\n`;
  }
}

export { JavaScriptCounts };
