import type { Annotation, JavaScriptTypes, PointerWidth } from "#src/target/javascript-types.ts";
import type { Binder, Expr, LipirFunction, Pattern, Program, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Declared, Of } from "#src/lipir/types.ts";
import { access, declaredTag, headTag } from "#src/target/javascript-layout.ts";
import { declared, expand, instantiate, operation, orderedKeyedEntries, substitute, unfold } from "#src/lipir/types.ts";
import { JavaScriptCoercions } from "#src/target/javascript-coercions.ts";
import { checkJavaScriptSums } from "#src/target/javascript-sums.ts";
import { numberLiteral } from "#src/target/javascript-literal.ts";
import { stmtParts } from "#src/lipir/names.ts";
import { typeOf } from "#src/lipir/typing.ts";

type Call = Extract<Expr, { readonly kind: "call" | "callRef" }>;
type Render = (expr: Expr, expected?: Type) => string;
type ClosedOver = Extract<Expr, { readonly kind: "closure" }>;
type Local = Binder | { readonly name: string; readonly cell: Expr };

const binds = (pattern: Pattern): readonly Binder[] => {
  if (pattern.kind === "bind") { return [pattern]; }
  return pattern.kind === "record" ? pattern.items.flatMap((item) => binds(item)) : [];
};

const patternsOf = (stmt: Stmt): readonly Pattern[] => {
  if (stmt.kind === "parts") { return [stmt.pattern]; }
  return stmt.kind === "switch" ? stmt.cases.map(({ pattern }) => pattern) : [];
};
const variables = (stmts: readonly Stmt[]): readonly Local[] => stmts.flatMap<Local>((stmt) => {
  if (stmt.kind === "let") { return [stmt]; }
  if (stmt.kind === "dropReuse") { return [{ name: stmt.token, cell: stmt.value }]; }
  if (stmt.kind === "unrollReuse") { return [{ name: stmt.name, type: stmt.type }, { name: stmt.token, cell: stmt.cell }]; }
  const nested = stmtParts(stmt).blocks.flatMap((block) => variables(block));
  const taken = patternsOf(stmt).flatMap((pattern) => binds(pattern));
  return stmt.kind === "catch" ? [...nested, { name: stmt.boundary, type: { kind: "boundary", value: stmt.type } }, { name: stmt.caught, type: stmt.type }] : [...nested, ...taken];
});

const substituteArguments = (item: Readonly<LipirFunction>, args: readonly Type[]): ReadonlyMap<string, Type> => new Map(args.map((type, index) => [item.typeParameters[index], type]));

const missing = (message: string): never => { throw new Error(`internal error: JavaScript emitter: ${message}`); };

// Projection gives each local its own name, so a function's checked types can be indexed across its blocks.
class JavaScriptValues {
  private readonly declarations: Declared;
  private readonly functions: ReadonlyMap<string, LipirFunction>;
  private readonly pointerWidth: PointerWidth;
  private readonly coercions: JavaScriptCoercions;
  private locals: ReadonlyMap<string, Type> = new Map();
  public result: Type = { kind: "never" };

  public constructor(program: Readonly<Program>, functions: Readonly<ReadonlyMap<string, LipirFunction>>, rendering: { readonly annotate: Annotation; readonly types: Readonly<JavaScriptTypes>; readonly pointerWidth: PointerWidth; readonly kept: (code: string, type: Type) => string }) {
    checkJavaScriptSums(program);
    this.declarations = declared(program);
    this.functions = functions;
    this.pointerWidth = rendering.pointerWidth;
    this.coercions = new JavaScriptCoercions(this.declarations, rendering);
  }

  public begin(item: Readonly<LipirFunction>): void {
    const binders = [...item.environment ?? [], item.evidence, ...item.parameters, ...variables(item.body)];
    const locals = new Map(binders.flatMap((binder) => "type" in binder ? [[binder.name, binder.type] as const] : []));
    this.locals = locals;
    for (const binder of binders) {
      if ("cell" in binder) { locals.set(binder.name, { kind: "token", cell: this.of(binder.cell) }); }
    }
    this.result = item.result;
  }

  public local(name: string): Type {
    return this.locals.get(name) ?? missing(`no variable ${name}`);
  }

  public of(expr: Expr): Type {
    return typeOf(expr, { declarations: this.declarations, functions: this.functions, variables: this.locals, fail: missing });
  }

  public call(expr: Call): { readonly evidence: Type; readonly parameters: readonly Type[] } {
    if (expr.kind === "call") {
      const item = this.functions.get(expr.callee) ?? missing(`no function ${expr.callee}`);
      const args = substituteArguments(item, expr.typeArguments);
      return { evidence: substitute(item.evidence.type, args), parameters: item.parameters.map(({ type }) => substitute(type, args)) };
    }
    const instance = instantiate(expand(this.declarations, this.of(expr.callee)), expr.typeArguments);
    const type = instance === undefined ? undefined : expand(this.declarations, instance);
    return type?.kind === "fn" ? type : missing("a call through a value of non-function type");
  }

  public environment(expr: ClosedOver): readonly Type[] {
    const item = this.functions.get(expr.code) ?? missing(`no function ${expr.code}`);
    const types = substituteArguments(item, expr.typeArguments ?? []);
    return (item.environment ?? []).map(({ type }) => substitute(type, types));
  }

  public payload(type: Type): Type {
    const cell = expand(this.declarations, type);
    return cell.kind === "cell" ? unfold(cell) : missing("a new value of non-cell type");
  }

  // The record type a record expression builds where one of the expected type goes, when the expected type says.
  public built(expr: Extract<Expr, { readonly kind: "record" }>, expected: Type | undefined): Of<"record"> | undefined {
    if (expected === undefined) { return undefined; }
    const target = expand(this.declarations, expected);
    if (target.kind === "record") { return target; }
    if (target.kind !== "union") { return undefined; }
    const actual = { kind: "record", items: expr.items.map((item): Type => item.kind === "empty" ? { kind: "never" } : this.of(item)) } as const;
    const matching = expand(this.declarations, this.coercions.target(actual, expected));
    return matching.kind === "record" ? matching : undefined;
  }

  // The tag of the variant a record expression builds. A type that is silent leaves it to the expression.
  public static variantOf(expr: Extract<Expr, { readonly kind: "record" }>, type: Of<"record"> | undefined): string | undefined {
    if (type !== undefined) { return headTag(type); }
    const first = expr.variant === true ? expr.items.at(0) : undefined;
    return first?.kind === "tag" ? declaredTag(first.value) : undefined;
  }

  // The tag of the variant a cell holds.
  public held(cell: Expr): string | undefined {
    const variants = this.coercions.layout.shapes(this.of(cell)).flatMap((item) => headTag(item) ?? []);
    if (variants.length > 1) { return missing("a hole in a cell of more than one variant"); }
    return variants.at(0);
  }

  // A record's JavaScript: a variant's object where its type or itself says it builds one, else an array.
  public record(expr: Extract<Expr, { readonly kind: "record" }>, expected: Type | undefined, render: Render): string {
    const type = this.built(expr, expected);
    const items = type?.items ?? [];
    const tag = JavaScriptValues.variantOf(expr, type);
    // A variant's object leaves its tag item out, which written would declare the tag's own value.
    return this.coercions.layout.record(tag, expr.items.map((item, index) => index === 0 && tag !== undefined ? "" : render(item, items[index])));
  }

  // The object that holds a hole and the hole's key there.
  public hole(expr: Extract<Expr, { readonly kind: "hole" }>, render: Render, untyped: () => string): string {
    const tag = expr.tag ?? this.held(expr.cell);
    const cell = render(expr.cell);
    if (tag === undefined) { return `[${cell}, ${expr.index}]`; }
    const path = this.coercions.layout.path(tag, expr.index);
    const holder = path.length === 1 ? cell : access(`(${cell}${untyped()})`, path.slice(0, -1));
    return `[${holder}, ${JSON.stringify(path.at(-1))}]`;
  }

  // Writes a value into a hole: at its place in the cell, or through the object and key a variable holds.
  public fill({ hole, value }: Extract<Stmt, { readonly kind: "fill" }>, { render, take }: { readonly render: Render; readonly take: Render }, untyped: () => string): string {
    const type = this.of(hole);
    const written = take(value, type.kind === "hole" ? type.value : undefined);
    if (hole.kind !== "hole") {
      const held = render(hole);
      return `${held}[0][${held}[1]] = ${written};`;
    }
    const tag = hole.tag ?? this.held(hole.cell);
    const cell = render(hole.cell);
    const holder = tag === undefined || this.coercions.layout.isStruct(tag) ? cell : `(${cell}${untyped()})`;
    return `${this.coercions.layout.item(holder, tag, hole.index)} = ${written};`;
  }

  public isString(type: Type): boolean {
    return this.coercions.layout.isString(type);
  }

  public slot(expected: Type | undefined, key: string): Type | undefined {
    if (expected === undefined) { return undefined; }
    const target = expand(this.declarations, expected);
    if (target.kind === "cap") { return operation(this.declarations, target, key); }
    return target.kind === "keyed" ? target.entries.find((item) => item.key === key)?.type : undefined;
  }

  public static evidenceEntries(expr: Extract<Expr, { readonly kind: "keyed" }>, expected: Of<"keyed">): readonly { readonly value: Expr; readonly type: Type }[] {
    const values = new Map(expr.entries.map(({ key, value }) => [key, value]));
    return orderedKeyedEntries(expected.entries).map(({ key, type }) => ({ value: values.get(key) ?? missing(`no evidence supplied for ${key}`), type }));
  }

  public slotName(record: Expr, key: string): string {
    const type = expand(this.declarations, this.of(record));
    if (type.kind !== "keyed" || type.evidence !== true) { return JSON.stringify(key); }
    const index = orderedKeyedEntries(type.entries).findIndex((entry) => entry.key === key);
    return index === -1 ? missing(`no evidence slot ${key}`) : String(index);
  }

  public literal(value: string, type: string): string {
    return numberLiteral(value, type, this.pointerWidth);
  }

  public numeric(expr: Expr, expected: Type): Of<"int" | "float"> | undefined {
    const target = expand(this.declarations, expr.kind === "tag" ? this.coercions.target(expr, expected) : expected);
    return target.kind === "int" || target.kind === "float" ? target : undefined;
  }

  public conversion(expr: Expr, expected: Type): string | undefined {
    const target = expand(this.declarations, expected);
    if (target.kind !== "cell" && target.kind !== "record" && target.kind !== "union" && target.kind !== "int" && target.kind !== "float" && target.kind !== "fn" && target.kind !== "keyed") { return undefined; }
    return this.coercions.converter(this.of(expr), expected);
  }

  public tailArguments(expr: Call, convert: string): string {
    return this.coercions.tailArguments(this.of(expr), this.result, convert);
  }

  public converters(): readonly string[] {
    return this.coercions.definitions();
  }

  public get adaptsAbort(): boolean { return this.coercions.adaptsAbort; }
}

export { JavaScriptValues };
