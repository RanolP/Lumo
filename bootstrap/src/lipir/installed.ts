import type { Expr, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Held, InstalledCaps, Operation } from "#src/lipir/installed-caps.ts";
import { deepest, fixable } from "#src/lipir/closed.ts";
import { heldKey, typesText } from "#src/lipir/installed-caps.ts";
import type { Given } from "#src/lipir/given.ts";

// The caps a block's withs install that the linked program fixes (lipir.typ 정적 연결): each clause is a function that
// Binds nothing, and what the clauses require is the platform's, already fixed, or installed by the same block. Such a cap
// Needs no value: performing one of its operations is a call of its clause. The program names it by a key that says what
// Its operations run, so two withs that install the same handler give the same cap.

type Closure = Extract<Expr, { readonly kind: "closure" }>;
type Keyed = Extract<Expr, { readonly kind: "keyed" }>;

interface Name { readonly name: string; readonly index: number; readonly type: Type }
// One handler of a with: the cell of what it requires with the caps that fill it, the variable of the caps it gives, a
// Bundle for each, and the variable each is bound to.
interface Site { readonly cell: string; readonly fills: readonly (Expr | undefined)[]; readonly installed: string; readonly bundles: readonly Keyed[]; readonly names: readonly Name[] }
// A cap of a site, by its bundle's index.
interface Own { readonly site: Site; readonly index: number }

interface Scope {
  // The type at the type arguments of the copy being made.
  readonly type: (type: Type) => Type;
  // The fixed cap an expression stands for, when it stands for one.
  readonly given: (expr: Expr) => Given | undefined;
  readonly caps: Readonly<InstalledCaps>;
}
interface Installation { readonly known: ReadonlyMap<string, Given>; readonly gone: readonly string[] }

const emptied = (expr: Expr): number | undefined => expr.kind === "new" && expr.value.kind === "record" && expr.value.items.every(({ kind }) => kind === "empty") ? expr.value.items.length : undefined;
const bundlesOf = (expr: Expr): readonly Keyed[] => {
  const bundles = expr.kind === "record" ? expr.items.flatMap((item) => item.kind === "keyed" ? [item] : []) : [];
  return expr.kind === "record" && bundles.length === expr.items.length ? bundles : [];
};
const environments = (bundles: readonly Keyed[]): readonly Expr[] => bundles.flatMap(({ entries }) => entries.flatMap(({ value }) => value.kind === "closure" ? value.environment ?? [] : [value]));

// The clauses of a block that bind nothing.
type Clauses = Readonly<ReadonlyMap<string, Closure>>;
const clausesOf = (stmts: readonly Stmt[]): Clauses => new Map(stmts.flatMap((stmt) => stmt.kind === "let" && stmt.value?.kind === "closure" && (stmt.value.environment ?? []).length === 0 ? [[stmt.name, stmt.value] as const] : []));

const fillOf = (stmts: readonly Stmt[], cell: string, index: number): Expr | undefined => stmts.flatMap((stmt) => stmt.kind === "fill" && stmt.hole.kind === "hole" && stmt.hole.index === index && stmt.hole.cell.kind === "var" && stmt.hole.cell.name === cell ? [stmt.value] : []).at(0);

// A handler's cell, with the number of caps it holds.
interface Cell { readonly name: string; readonly holes: number }

// The handler whose caps `installed` holds, when its slot functions bind only such clauses and the with's cell.
const siteOf = ({ name: installed, value }: Extract<Stmt, { readonly kind: "assign" }>, { name: cell, holes }: Cell, { stmts, clauses }: { readonly stmts: readonly Stmt[]; readonly clauses: Clauses }): Site | undefined => {
  const bundles = bundlesOf(value);
  if (bundles.length === 0 || environments(bundles).some((each) => each.kind !== "var" || !clauses.has(each.name) && each.name !== cell)) {return undefined;}
  const names = stmts.flatMap((stmt) => stmt.kind === "let" && stmt.value?.kind === "field" && stmt.value.record.kind === "var" && stmt.value.record.name === installed ? [{ name: stmt.name, index: stmt.value.index, type: stmt.type }] : []);
  return { cell, installed, bundles, names, fills: Array.from({ length: holes }, (_hole, index) => fillOf(stmts, cell, index)) };
};

// The handlers a block installs. Projection makes a handler's cell first, then its clauses, then its caps, so the cell is
// The last one made before them.
const sitesOf = (stmts: readonly Stmt[], clauses: Clauses): readonly Site[] => {
  const cells: Cell[] = [];
  return stmts.flatMap((stmt): readonly Site[] => {
    if (stmt.kind !== "assign") {return [];}
    const holes = emptied(stmt.value);
    if (holes !== undefined) {cells.push({ name: stmt.name, holes });}
    const cell = cells.at(-1);
    const site = cell === undefined ? undefined : siteOf(stmt, cell, { stmts, clauses });
    return site === undefined ? [] : [site];
  });
};

// The caps of one block that the program fixes.
class Block {
  private readonly scope: Scope;
  private readonly clauses: Clauses;
  private readonly owners: ReadonlyMap<string, Own>;
  private readonly live: readonly Site[];
  private readonly keys = new Map<Keyed, string>();

  public constructor(stmts: readonly Stmt[], scope: Readonly<Scope>) {
    this.scope = scope;
    this.clauses = clausesOf(stmts);
    const sites = sitesOf(stmts, this.clauses);
    this.owners = new Map(sites.flatMap((site) => site.names.map(({ name, index }) => [name, { site, index }] as const)));
    this.live = this.settled(sites.filter((site) => this.typesOf(site).every((type) => fixable(type))));
  }

  // Handlers installed around each other without end would ask for copies without end.
  public installation(): Installation {
    const layers = 1 + Math.max(0, ...this.live.flatMap(({ fills }) => fills.map((fill) => this.layersOf(fill))));
    if (layers > deepest) {return { known: new Map(), gone: [] };}
    for (const bundle of this.live.flatMap(({ bundles }) => bundles)) {this.keys.set(bundle, this.scope.caps.key(this.codeOf(bundle)));}
    for (const site of this.live) {for (const bundle of site.bundles) {this.scope.caps.add(this.keys.get(bundle) ?? "", { operations: this.operations(site, bundle), layers });}}
    const known = this.live.flatMap((site) => site.names.map(({ name, index }) => [name, this.given({ site, index })] as const));
    return { known: new Map(known), gone: this.live.flatMap((site) => [site.cell, site.installed, ...site.names.map(({ name }) => name), ...environments(site.bundles).flatMap((each) => each.kind === "var" ? [each.name] : [])]) };
  }

  // Of these handlers, the ones whose clauses require only caps that are fixed once these are.
  private settled(sites: readonly Site[]): readonly Site[] {
    const kept = sites.filter(({ fills }) => fills.every((fill) => this.resolve(fill, sites) !== undefined));
    return kept.length === sites.length ? kept : this.settled(kept);
  }

  private typesOf({ bundles }: Site): readonly Type[] {
    const slots = bundles.flatMap(({ entries }) => entries.flatMap(({ value }) => value.kind === "closure" ? [value] : []));
    const clauses = environments(bundles).flatMap((each) => each.kind === "var" ? [this.clauses.get(each.name)] : []);
    return [...slots, ...clauses].flatMap((each) => each?.typeArguments ?? []).map((type) => this.scope.type(type));
  }

  // The cap a hole is filled with, when the program fixes it: one of this block's or one already fixed.
  private resolve(fill: Expr | undefined, live = this.live): Given | Own | undefined {
    const own = fill?.kind === "var" ? this.owners.get(fill.name) : undefined;
    if (own !== undefined) {return live.includes(own.site) ? own : undefined;}
    return fill === undefined ? undefined : this.scope.given(fill);
  }

  private layersOf(fill: Expr | undefined): number {
    const cap = this.resolve(fill);
    return cap === undefined || "site" in cap ? 0 : this.scope.caps.of(cap)?.layers ?? 0;
  }

  // What a cap's operations run, written out from that cap on: each cap of the block once, numbered as it is met.
  private codeOf(from: Keyed): string {
    const met = [from];
    const texts: string[] = [];
    for (const bundle of met) {
      const site = this.live.find(({ bundles }) => bundles.includes(bundle));
      const required = (site?.fills ?? []).map((fill) => {
        const cap = this.resolve(fill);
        if (cap === undefined || !("site" in cap)) {return cap?.key ?? "";}
        const found = cap.site.bundles[cap.index];
        if (!met.includes(found)) {met.push(found);}
        return `^${met.indexOf(found)}`;
      });
      texts.push(bundle.entries.map(({ key, value }) => `${key}:${value.kind === "closure" ? this.slotCode(value, required) : ""}`).join(";"));
    }
    return texts.join("|");
  }

  private slotCode(slot: Closure, required: readonly string[]): string {
    const environment = (slot.environment ?? []).map((each) => {
      const clause = this.clause(each);
      return clause === undefined ? `<${required.join(",")}>` : heldKey(clause);
    });
    return `${slot.code}[${typesText((slot.typeArguments ?? []).map((type) => this.scope.type(type)))}](${environment.join(",")})`;
  }

  private clause(expr: Expr): Held | undefined {
    const clause = expr.kind === "var" ? this.clauses.get(expr.name) : undefined;
    return clause && { kind: "clause", code: clause.code, types: (clause.typeArguments ?? []).map((type) => this.scope.type(type)) };
  }

  private given({ site, index }: Own): Given {
    const type = site.names.find((each) => each.index === index)?.type;
    if (type === undefined) {throw new Error("internal error: an installed cap has no name");}
    return { kind: "given", key: this.keys.get(site.bundles[index]) ?? "", type: this.scope.type(type) };
  }

  private operations(site: Site, bundle: Keyed): ReadonlyMap<string, Operation> {
    const caps = site.fills.flatMap((fill) => {
      const cap = this.resolve(fill);
      if (cap === undefined) {return [];}
      return ["site" in cap ? this.given(cap) : cap];
    });
    return new Map(bundle.entries.flatMap(({ key, value }) => value.kind === "closure" ? [[key, { code: value.code, types: (value.typeArguments ?? []).map((type) => this.scope.type(type)), environment: (value.environment ?? []).map((each): Held => this.clause(each) ?? { kind: "required", caps }) }] as const] : []));
  }
}

/**
 * The caps the withs of a block install that the program fixes.
 * @param {readonly Stmt[]} stmts The block.
 * @param {Scope} scope What is fixed around it.
 * @returns {Installation} Each cap by the variable that held it, and the variables no longer needed.
 */
const installation = (stmts: readonly Stmt[], scope: Readonly<Scope>): Installation => new Block(stmts, scope).installation();

export { installation };
export type { Installation, Scope };
