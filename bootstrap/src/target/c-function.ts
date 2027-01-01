import type { Binder, Expr, Pattern, Stmt, Type } from "#src/lipir/syntax.ts";
import { addressOf, assign, dropValue, dupValue, generic, held, storage, witness } from "#src/target/c-values.ts";
import { binds, condition, mergedCases } from "#src/target/c-pattern.ts";
import type { CValue } from "#src/target/c-values.ts";
import type { Cases } from "#src/syntax.ts";
import type { Emitted } from "#src/target/c-emitting.ts";
import { FunctionFrame } from "#src/target/c-frame.ts";
import { dispatch } from "#src/syntax.ts";
import { expand } from "#src/lipir/types.ts";
import { localName } from "#src/target/c-program.ts";

// A LIPIR function as a C function (lipir.typ 백엔드 C). Variables are C locals, a type parameter's values live in
// Bytes their witness sizes, a loop is a C loop with labels for break and continue, and a catch is a block with a label
// That every abort inside it goes to. A function that may abort returns the boundary it aborted to beside its result,
// And each `call!` checks it: an abort goes to the innermost catch with its boundary, or the function returns it.

interface Loop { readonly next: string; readonly done: string }

class FunctionEmitter extends FunctionFrame {
  private readonly loops = new Map<string, Loop>();

  private readonly stmtCases: Cases<Stmt, () => void> = {
    let: (stmt) => () => {this.let(stmt);},
    assign: (stmt) => () => {
      const target = this.lookup(stmt.name);
      assign(this, generic(target.value.ctype) ? target.value.expression : target.value.expression, this.take(stmt.value, target.value.type, false));
    },
    expr: (stmt) => () => {
      const { value, owned } = this.calls.expr(stmt.value);
      if (owned) {dropValue(this, value);}
    },
    parts: (stmt) => () => {this.bindPattern(stmt.pattern, this.subject(stmt));},
    dup: (stmt) => () => {
      const { value, owned } = this.calls.expr(stmt.value);
      if (owned) {dupValue(this, value, true);}
    },
    drop: (stmt) => () => {
      const { value, owned } = this.calls.expr(stmt.value);
      if (owned) {dropValue(this, value);}
    },
    dropReuse: (stmt) => () => {this.dropReuse(stmt);},
    unrollReuse: (stmt) => () => {this.unrollReuse(stmt);},
    fill: (stmt) => () => {
      const hole = this.calls.expr(stmt.hole).value;
      const type = expand(this.types.declared, hole.type);
      if (type.kind !== "hole") {throw new Error("internal error: a fill of no hole");}
      const value = this.take(stmt.value, type.value, true);
      assign(this, generic(value.ctype) ? `(${hole.expression})` : `*(${value.ctype.native} *)(${hole.expression})`, value);
    },
    switch: (stmt) => () => {this.switch(stmt);},
    loop: (stmt) => () => {
      const loop = { next: this.types.fresh("next"), done: this.types.fresh("done") };
      this.loops.set(stmt.label, loop);
      this.line("for (;;) {", "{");
      this.stmts(stmt.body);
      this.line("}", `${loop.next}:;`, "}", `${loop.done}:;`);
    },
    break: (stmt) => () => {this.line(`goto ${this.loop(stmt.label).done};`);},
    continue: (stmt) => () => {this.line(`goto ${this.loop(stmt.label).next};`);},
    return: (stmt) => () => {this.returned(this.take(stmt.value, this.item.result, false));},
    tailcall: (stmt) => () => {
      const value = this.calls.tail(stmt.value);
      if (value !== undefined) {this.returned(this.calls.convert(value, this.item.result));}
    },
    catch: (stmt) => () => {this.caught(stmt);},
    abort: (stmt) => () => {
      const boundary = this.calls.expr(stmt.boundary).value;
      const type = expand(this.types.declared, boundary.type);
      if (type.kind !== "boundary") {throw new Error("internal error: an abort to no boundary");}
      const value = held(this, this.take(stmt.value, type.value, true));
      const aborted = this.types.fresh("aborted");
      this.line(`const LumoBoundary *${aborted} = lumo_abort_with(${boundary.expression}, ${addressOf(value)});`);
      this.propagate(aborted);
    },
  };

  public emit(): string {
    this.prologue();
    this.stmts(this.item.body);
    this.line("__builtin_unreachable();");
    return this.render();
  }

  public stmts(body: readonly Stmt[]): void {
    for (const stmt of body) {dispatch(stmt, this.stmtCases)();}
  }

  // A C block of statements, whose locals end with it.
  private block(body: readonly Stmt[]): void {
    this.line("{");
    this.stmts(body);
    this.line("}");
  }

  private loop(label: string): Loop {
    const found = this.loops.get(label);
    if (found === undefined) {throw new Error(`internal error: no C loop ${label}`);}
    return found;
  }


  private let(stmt: Extract<Stmt, { readonly kind: "let" }>): void {
    if (stmt.value === undefined) {
      this.uninitialized(stmt);
      return;
    }
    this.remember(stmt.name, stmt.value);
    const { value, owned } = this.calls.expr(stmt.value, stmt.type);
    const converted = this.calls.convert(value, stmt.type);
    this.bind(stmt, this.stored(localName(stmt.name), converted), !owned);
  }

  // A variable declared before the code that gives it its value.
  private uninitialized(stmt: Readonly<Binder>): void {
    const name = localName(stmt.name);
    const ctype = this.types.lower(stmt.type);
    if (generic(ctype)) {this.line(`_Alignas(max_align_t) unsigned char ${name}[(${witness(this, stmt.type)})->size];`, `memset(${name}, 0, sizeof ${name});`);}
    else {this.line(`${ctype.native} ${name} = {0};`);}
    this.bind(stmt, { expression: name, type: stmt.type, ctype }, false);
  }

  // What a variable's value says that later code uses: the evidence slot it holds and the tag its cell was built with.
  private remember(name: string, value: Expr): void {
    if (value.kind === "slot" && value.record.kind === "var") {this.slotAliases.set(name, `${value.record.name}.${value.key}`);}
    const first = value.kind === "new" && value.value.kind === "record" ? value.value.items.at(0) : undefined;
    if (first?.kind === "tag") {this.cellTags.set(name, first.value);}
  }

  // A C local `name` that holds a copy of the value.
  private stored(name: string, value: Readonly<CValue>): CValue {
    if (!generic(value.ctype)) {
      this.line(`${value.ctype.native} ${name} = ${value.expression};`);
      return { ...value, expression: name };
    }
    this.line(`_Alignas(max_align_t) unsigned char ${name}[(${witness(this, value.type)})->size];`);
    assign(this, name, value);
    return { ...value, expression: name };
  }

  // The payload a cell of a type holds, its witness, and its Block length when that is a C constant.
  private payload(cell: Type): { readonly type: Type; readonly layout?: string } {
    const { type, layout } = this.types.payload(cell);
    return { type: type.source, ...layout !== undefined && { layout } };
  }

  private dropReuse(stmt: Extract<Stmt, { readonly kind: "dropReuse" }>): void {
    const token = localName(stmt.token);
    const { value, owned } = this.calls.expr(stmt.value);
    this.line(`lumo_release(${token});`);
    if (!owned) {
      this.line(`${token} = NULL;`);
      return;
    }
    const payload = this.payload(value.type);
    this.tokenLayouts.set(stmt.token, payload.layout);
    this.line(`${token} = lumo_drop_reuse(${witness(this, payload.type)}, ${value.expression});`);
  }

  private unrollReuse(stmt: Extract<Stmt, { readonly kind: "unrollReuse" }>): void {
    const { value, owned } = this.calls.expr(stmt.cell);
    const target = this.unrolled(stmt.token, { value, owned });
    const converted = this.calls.convert(target, stmt.type);
    const name = localName(stmt.name);
    if (generic(converted.ctype)) {this.line(`unsigned char *${name} = ${converted.expression};`);}
    else {this.line(`${converted.ctype.native} ${name} = ${converted.expression};`);}
    this.bind(stmt, { ...converted, expression: name }, false);
  }

  // What a cell holds, moved out of it; an owned cell's Block becomes the token's.
  private unrolled(token: string, { value, owned }: Emitted): CValue {
    const name = localName(token);
    const payload = this.payload(value.type);
    const target = storage(this, payload.type, "unrolled");
    this.line(`lumo_release(${name});`);
    if (owned) {
      this.tokenLayouts.set(token, payload.layout);
      this.line(`${name} = lumo_unroll_reuse(${witness(this, payload.type)}, ${addressOf(target)}, ${value.expression});`);
    } else {this.line(`${name} = NULL;`, `lumo_retain(${value.expression});`, `lumo_unroll(${witness(this, payload.type)}, ${addressOf(target)}, ${value.expression});`);}
    return target;
  }

  // What a switch takes apart: its binds own the parts, unless it only reads the value.
  private subject(stmt: Extract<Stmt, { readonly kind: "switch" | "parts" }>): CValue {
    const { value, owned } = this.calls.expr(stmt.value);
    return held(this, owned || stmt.reads === true ? value : dupValue(this, value, true));
  }

  private switch(stmt: Extract<Stmt, { readonly kind: "switch" }>): void {
    const subject = this.subject(stmt);
    for (const [index, { patterns, body }] of mergedCases(stmt.cases).entries()) {
      this.line(`${index === 0 ? "" : "else "}if (${patterns.length === 1 ? condition(this, patterns[0], subject) : patterns.map((pattern) => `(${condition(this, pattern, subject)})`).join(" || ")}) {`);
      this.bindPattern(patterns[0], subject);
      this.stmts(body);
      this.line("}");
    }
    this.line("else { __builtin_unreachable(); }");
  }

  private bindPattern(pattern: Pattern, value: Readonly<CValue>): void {
    for (const [binder, part] of binds(this, pattern, value)) {this.local(binder, generic(this.types.lower(binder.type)) ? `(unsigned char *)${addressOf(part)}` : this.calls.convert(part, binder.type).expression, false);}
  }

  // An abort to this catch's boundary runs its handler; any other drops what the catch owes and leaves.
  private caught(stmt: Extract<Stmt, { readonly kind: "catch" }>): void {
    const type: Type = { kind: "boundary", value: stmt.type };
    const store = storage(this, stmt.type, "caught");
    const labels = { boundary: this.types.fresh("boundary"), abort: this.types.fresh("abort"), done: this.types.fresh("caught") };
    this.line(`LumoBoundary ${labels.boundary} = {${addressOf(store)}, ${witness(this, stmt.type)}};`);
    this.bind({ name: stmt.boundary, type }, { expression: `(&${labels.boundary})`, type, ctype: this.types.lower(type) }, true);
    this.catches.push(labels.abort);
    this.block(stmt.body);
    this.catches.pop();
    this.handled(stmt, { store, ...labels });
  }

  private handled(stmt: Extract<Stmt, { readonly kind: "catch" }>, at: { readonly store: CValue; readonly boundary: string; readonly abort: string; readonly done: string }): void {
    const aborted = this.abortedLocal();
    this.line(`goto ${at.done};`, `${at.abort}:;`, `if (${aborted} == &${at.boundary}) {`);
    this.local({ name: stmt.caught, type: stmt.type }, at.store.expression, false);
    this.stmts(stmt.handler);
    this.line("} else {");
    this.dropOwed(stmt.owed ?? []);
    this.propagate(aborted);
    this.line("}", `${at.done}:;`);
  }
}

export { FunctionEmitter };
