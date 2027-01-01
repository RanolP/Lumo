import type { LipirFunction, Pattern, Stmt, Type } from "#src/lipir/syntax.ts";
import { ReadCalls, isSame } from "#src/lipir/read-calls.ts";
import { givenAway, readBy } from "#src/lipir/reads.ts";
import { plain, typedBinds, variableTypes } from "#src/lipir/counts.ts";
import type { Context } from "#src/lipir/read-calls.ts";
import type { Parameter } from "#src/lipir/reads.ts";
import { blocksWith } from "#src/lipir/rewrite.ts";
import { fieldTypes } from "#src/lipir/subtype.ts";
import { spare } from "#src/lipir/spare.ts";
import { stmtParts } from "#src/lipir/names.ts";

// One function without the counts it can do without, at the parameters each function is taken to only read (lipir.typ
// 읽기만 하는 값).

// `more` names the parameters, of this function or one it calls, that it does more with than read them.
interface Settled { readonly item: LipirFunction; readonly more: readonly Parameter[] }

const counted = (stmt: Stmt): string | undefined => stmt.kind === "dup" && stmt.value.kind === "var" ? stmt.value.name : undefined;

class FunctionReads {
  private readonly context: Context;
  private readonly item: LipirFunction;
  private readonly types: Map<string, Type>;
  // The parameters taken to be only read.
  private readonly read: ReadonlySet<string>;
  // The variable whose value holds each part that is read where it is.
  private readonly holders = new Map<string, string>();

  public constructor(context: Readonly<Context>, item: Readonly<LipirFunction>) {
    this.context = context;
    this.item = item;
    this.types = new Map(variableTypes(item));
    const reads = context.reads.get(item.name);
    this.read = new Set(item.parameters.filter((_parameter, at) => reads?.has(at) === true).map(({ name }) => name));
  }

  public settled(): Settled {
    const calls = new ReadCalls(this.context, this.item, this.types);
    const [read, needed] = this.unowned(calls.marked(this.item.body));
    const body = this.sweptThrough(calls.untailed(this.sweptThrough(read)));
    const more = new Set([...needed, ...this.dups(body).map((name) => this.root(name))]);
    const own = this.item.parameters.flatMap(({ name }, at) => this.read.has(name) && more.has(name) ? [[this.item.name, at] as const] : []);
    return { item: { ...this.item, body }, more: [...own, ...givenAway(body, this.context.reads)] };
  }

  // The body without the reference it had of each parameter it only reads, and the parameters whose reference it needs.
  private unowned(stmts: readonly Stmt[]): readonly [readonly Stmt[], readonly string[]] {
    const needed: string[] = [];
    let body = stmts;
    for (const name of this.read) {
      const spared = this.spared(body, name);
      if (spared === undefined) {needed.push(name);}
      body = spared ?? body;
    }
    return [body, needed];
  }

  // The statements with one reference of a variable spared, or undefined where they need it.
  private spared(stmts: readonly Stmt[], name: string): readonly Stmt[] | undefined {
    const parts = new Set<string>();
    const spared = spare(stmts, {
      name, holders: this.chain(name), outlives: this.read.has(this.root(name)), reads: (call) => readBy(call, this.context.reads),
      counts: (pattern) => {
        const binds = this.parts(name, pattern);
        for (const bind of binds ?? []) {parts.add(bind);}
        return binds?.map((bind) => ({ kind: "dup", value: { kind: "var", name: bind } }));
      },
    });
    if (spared !== undefined) {for (const part of parts) {this.holders.set(part, name);}}
    return spared;
  }

  // The binds of a pattern that hold something counted, when each is the part it names and not one converted from it.
  private parts(name: string, pattern: Pattern): readonly string[] | undefined {
    const { declarations } = this.context;
    const type = this.types.get(name);
    const names = typedBinds(pattern).filter((bind) => !plain(declarations, bind.type)).map((bind) => bind.name);
    return names.length === 0 || type !== undefined && this.binds(pattern, type) ? names : undefined;
  }

  private binds(pattern: Pattern, type: Type): boolean {
    const { declarations } = this.context;
    if (pattern.kind === "bind") {return plain(declarations, pattern.type) || isSame(declarations, type, pattern.type);}
    if (pattern.kind !== "record") {return true;}
    const parts = fieldTypes(declarations, type, pattern.items.map((item) => item.kind === "tag" ? item.value : undefined));
    return parts !== undefined && pattern.items.every((item, index) => this.binds(item, parts[index]));
  }

  // The variables that hold a part, the nearest first.
  private chain(name: string): readonly string[] {
    const holder = this.holders.get(name);
    return holder === undefined ? [] : [holder, ...this.chain(holder)];
  }

  private root(name: string): string {
    return this.chain(name).at(-1) ?? name;
  }

  // The statements without the dups they can do without. Each one spared may let another go.
  private sweptThrough(stmts: readonly Stmt[]): readonly Stmt[] {
    const swept = this.swept(stmts);
    return swept === stmts ? stmts : this.sweptThrough(swept);
  }

  private swept(stmts: readonly Stmt[]): readonly Stmt[] {
    let current = stmts;
    for (let index = 0; index < current.length;) {
      const name = counted(current[index]);
      const spared = name === undefined ? undefined : this.spared(current.slice(index + 1), name);
      const stmt = spared === undefined ? this.sweptIn(current[index]) : current[index];
      if (spared !== undefined) {current = [...current.slice(0, index), ...spared];} else if (stmt !== current[index]) {current = current.with(index, stmt);}
      index += spared === undefined ? 1 : 0;
    }
    return current;
  }

  private sweptIn(stmt: Stmt): Stmt {
    const swept = new Map(stmtParts(stmt).blocks.map((block) => [block, this.swept(block)]));
    return [...swept].every(([block, made]: readonly [readonly Stmt[], readonly Stmt[]]) => block === made) ? stmt : blocksWith(stmt, (block) => swept.get(block) ?? block);
  }

  private dups(stmts: readonly Stmt[]): readonly string[] {
    return stmts.flatMap((stmt) => [counted(stmt) ?? [], this.dups(stmtParts(stmt).blocks.flat())].flat());
  }
}

/**
 * One function without the counts it can do without.
 * @param {Context} context The program's functions and the parameters each only reads.
 * @param {LipirFunction} item The function.
 * @returns {Settled} The function, and the parameters it or a function it calls does more with than read them.
 */
export const settle = (context: Readonly<Context>, item: Readonly<LipirFunction>): Settled => new FunctionReads(context, item).settled();
