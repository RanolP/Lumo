import type { Binder, Expr, KeyedType, LipirFunction, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Held, InstalledCaps, Operation } from "#src/lipir/installed-caps.ts";
import { exprWith, keepName, keepType, stmtWith } from "#src/lipir/rewrite.ts";
import { givenOperation, isGiven } from "#src/lipir/given.ts";
import type { BlockRewrite } from "#src/lipir/rewrite.ts";
import type { Given } from "#src/lipir/given.ts";
import type { Substitution } from "#src/lipir/types.ts";
import { closed } from "#src/lipir/closed.ts";
import { installation } from "#src/lipir/installed.ts";
import { substitute } from "#src/lipir/types.ts";

// One function of static linking (lipir.typ 정적 연결): what a call hands its callee and the linked program already fixes, the platform's
// Caps, the caps a with installs whose clauses bind nothing, and closed type arguments, is written into a copy of the
// Callee instead of being handed over when it runs. A call of an operation of a cap so fixed is a call of what
// Implements it. Any other cap is still handed over.

type Call = Extract<Expr, { readonly kind: "call" }>;
type CallRef = Extract<Expr, { readonly kind: "callRef" }>;
type Closure = Extract<Expr, { readonly kind: "closure" }>;
type Knowns = Readonly<ReadonlyMap<string, Given>>;

// What a copy of a function is made for: its type arguments, when they are closed, the caps known among its evidence and
// Among its parameters and environment, and what the environment of a slot function of an installed cap holds.
interface Fixed { readonly types: readonly Type[]; readonly evidence: Knowns; readonly variables: Knowns; readonly held: Readonly<ReadonlyMap<string, Held>> }

// A call as its caller writes it, with what it hands over linked.
interface Handing { readonly item: LipirFunction; readonly types: readonly Type[]; readonly held?: Readonly<ReadonlyMap<string, Held>>; readonly evidence: Expr; readonly operands: readonly Expr[] }

interface Copies {
  readonly caps: Readonly<InstalledCaps>;
  // The functions that recurse polymorphically, which are never copied for their type arguments (polymorphic.ts).
  readonly polymorphic: Readonly<ReadonlySet<string>>;
  readonly function: (name: string) => LipirFunction;
  readonly copy: (item: LipirFunction, fixed: Fixed) => string;
}

const entriesOf = (type: Type): readonly KeyedType[] => type.kind === "keyed" ? type.entries : [];
const nothing: Knowns = new Map();
const heldBy = (item: Readonly<LipirFunction>, { environment }: Operation): ReadonlyMap<string, Held> => new Map((item.environment ?? []).map(({ name }, index) => [name, environment[index]] as const));

// Whether a statement makes, fills or shares part of a handler the program fixed, whose variables are `gone`.
const builds = (stmt: Stmt, gone: Readonly<ReadonlySet<string>>): boolean => {
  if (stmt.kind === "assign" || stmt.kind === "let") {return gone.has(stmt.name);}
  if (stmt.kind === "dup" || stmt.kind === "drop") {return stmt.value.kind === "var" && gone.has(stmt.value.name);}
  return stmt.kind === "fill" && stmt.hole.kind === "hole" && stmt.hole.cell.kind === "var" && gone.has(stmt.hole.cell.name);
};

// Statements without those handlers.
const without = (stmts: readonly Stmt[], gone: Readonly<ReadonlySet<string>>): readonly Stmt[] => {
  const kept = <Owing extends { readonly owed?: readonly string[] }>(made: Owing): Owing => made.owed === undefined ? made : { ...made, owed: made.owed.filter((name) => !gone.has(name)) };
  const to: BlockRewrite = {
    name: keepName, type: keepType,
    expr: (expr): Expr => {
      const made = exprWith(expr, to);
      return made.kind === "call" || made.kind === "callRef" ? kept(made) : made;
    },
    block: (block): readonly Stmt[] => block.filter((stmt) => !builds(stmt, gone)).map((stmt) => stmtWith(stmt, to)).map((made) => made.kind === "catch" ? kept(made) : made),
  };
  return gone.size === 0 ? stmts : to.block(stmts);
};

// One copy of a function. Linking recurses through expressions and statements, so its methods live together.
class FunctionLinker {
  private readonly copies: Copies;
  private readonly item: LipirFunction;
  private readonly fixed: Fixed;
  private readonly by: Substitution;
  private readonly known: Map<string, Given>;
  private readonly gone = new Set<string>();
  private readonly to: BlockRewrite;

  public constructor(copies: Copies, item: LipirFunction, fixed: Readonly<Fixed>) {
    this.copies = copies;
    this.item = item;
    this.fixed = fixed;
    this.by = new Map(fixed.types.map((type, index) => [item.typeParameters[index], type]));
    this.known = new Map(fixed.variables);
    this.to = { name: keepName, type: (type): Type => substitute(type, this.by), expr: (expr): Expr => this.value(expr), block: (stmts): readonly Stmt[] => this.block(stmts) };
  }

  public linked(name: string): LipirFunction {
    const { environment, evidence, parameters, typeParameters, ...kept } = this.item;
    const { types, evidence: given, held } = this.fixed;
    const binders = (parts: readonly Binder[]): readonly Binder[] => parts.filter((part) => !this.fixed.variables.has(part.name) && !held.has(part.name)).map((part) => this.binder(part));
    const type = this.to.type(evidence.type);
    const bound = binders(environment ?? []);
    return {
      ...kept, name, typeParameters: typeParameters.slice(types.length), ...bound.length > 0 && { environment: bound },
      evidence: { ...evidence, type: type.kind === "keyed" ? { ...type, entries: type.entries.filter(({ key }) => !given.has(key)) } : type },
      parameters: binders(parameters), result: this.to.type(kept.result), body: without(this.block(kept.body), this.gone),
    };
  }

  // A call of `item` for what it is handed: what is fixed goes into the copy it calls. A copy made without its type
  // Arguments knows no cap whose type names its type parameters, so such a cap is handed over as a record.
  public call(call: Omit<Call, "callee" | "evidence" | "typeArguments" | "arguments">, { item, types, held = new Map(), evidence, operands }: Readonly<Handing>): Call {
    const fixed = !this.copies.polymorphic.has(item.name) && types.every((type) => closed(type));
    const fixes = (type: Type | undefined, value: Expr | undefined): value is Given => isGiven(value) && (fixed || (type !== undefined && closed(type)));
    const typeOf = new Map(entriesOf(item.evidence.type).map(({ key, type }) => [key, type] as const));
    const handed = evidence.kind === "keyed" ? evidence.entries : [];
    const known = new Map(handed.flatMap(({ key, value }) => fixes(typeOf.get(key), value) ? [[key, value] as const] : []));
    const variables = new Map(item.parameters.flatMap(({ name, type }, index) => fixes(type, operands[index]) ? [[name, operands[index]] as const] : []));
    return {
      ...call, callee: this.copies.copy(item, { types: fixed ? types : [], evidence: known, variables, held }), typeArguments: fixed ? [] : types,
      evidence: evidence.kind === "keyed" ? { ...evidence, entries: handed.filter(({ key }) => !known.has(key)).map(({ key, value }) => ({ key, value: this.record(value) })) } : evidence,
      arguments: operands.filter((_operand, index) => !variables.has(item.parameters[index]?.name ?? "")).map((operand) => this.record(operand)),
    };
  }

  private binder(part: Binder): Binder {
    return { ...part, type: this.to.type(part.type) };
  }

  private types(types: readonly Type[] = []): readonly Type[] {
    return types.map((type) => this.to.type(type));
  }

  private isEvidence(expr: Expr): boolean {
    return expr.kind === "var" && expr.name === this.item.evidence.name;
  }

  private block(stmts: readonly Stmt[]): readonly Stmt[] {
    const { known, gone } = installation(stmts, { type: this.to.type, caps: this.copies.caps, given: (expr) => this.given(expr) });
    for (const [name, given] of known) {this.known.set(name, given);}
    for (const name of gone) {this.gone.add(name);}
    return stmts.flatMap((stmt) => this.stmt(stmt));
  }

  private stmt(stmt: Stmt): readonly Stmt[] {
    if (builds(stmt, this.gone)) {return [];}
    const given = (stmt.kind === "let" || stmt.kind === "dup" || stmt.kind === "drop") && stmt.value !== undefined ? this.given(stmt.value) : undefined;
    if (given === undefined) {
      const made = stmtWith(stmt, this.to);
      // An operation of the platform's is no Lumo function: a call of it needs no frame to be kept or given up.
      return [made.kind === "tailcall" && givenOperation(made.value) !== undefined ? { kind: "return", value: made.value } : made];
    }
    if (stmt.kind === "let") {this.known.set(stmt.name, given);}
    return [];
  }

  // The cap an expression stands for, when the program fixes it.
  private given(expr: Expr): Given | undefined {
    if (expr.kind === "given") {return expr;}
    if (expr.kind === "var") {return this.known.get(expr.name);}
    if (expr.kind === "slot" && this.isEvidence(expr.record)) {return this.fixed.evidence.get(expr.key);}
    const cell = expr.kind === "field" && expr.record.kind === "load" && expr.record.cell.kind === "var" ? this.fixed.held.get(expr.record.cell.name) : undefined;
    return cell?.kind === "required" && expr.kind === "field" ? cell.caps[expr.index] : undefined;
  }

  // An expression with what the program fixes left as `given`, for a callee that takes it so.
  private handed(expr: Expr): Expr {
    return this.given(expr) ?? this.value(expr);
  }

  private value(expr: Expr): Expr {
    const given = this.given(expr);
    if (given !== undefined) {return this.record(given);}
    if (expr.kind === "slot" && this.isEvidence(expr.record)) {return expr;}
    if (this.isEvidence(expr) && this.fixed.evidence.size > 0) {return this.record(this.evidence(expr));}
    return this.unfixed(expr);
  }

  // An expression the program does not fix, whose parts it may.
  private unfixed(expr: Expr): Expr {
    if (expr.kind === "closure") {return this.closure(expr);}
    if (expr.kind === "call") {return this.direct(expr);}
    return expr.kind === "callRef" ? this.callRef(expr) : exprWith(expr, this.to);
  }

  private direct({ callee, typeArguments, evidence, arguments: operands, ...call }: Call): Call {
    return this.call(call, { item: this.copies.function(callee), types: this.types(typeArguments), evidence: this.evidence(evidence), operands: operands.map((operand) => this.handed(operand)) });
  }

  // Where a value is needed, a cap a with installed is a record of its operations' copies.
  private record(expr: Expr): Expr {
    if (expr.kind === "keyed") {return { ...expr, entries: expr.entries.map(({ key, value }) => ({ key, value: this.record(value) })) };}
    const installed = isGiven(expr) ? this.copies.caps.of(expr) : undefined;
    return installed === undefined ? expr : { kind: "keyed", entries: [...installed.operations].map(([key, operation]: readonly [string, Operation]) => ({ key, value: { kind: "closure", code: this.slot(operation) } })) };
  }

  private slot(operation: Operation): string {
    const item = this.copies.function(operation.code);
    return this.copies.copy(item, { types: operation.types, evidence: nothing, variables: nothing, held: heldBy(item, operation) });
  }

  // The evidence a call hands on: this function's own record handed on whole is written out entry by entry.
  private evidence(expr: Expr): Expr {
    if (expr.kind === "keyed") {return { ...expr, entries: expr.entries.map(({ key, value }) => ({ key, value: this.handed(value) })) };}
    if (!this.isEvidence(expr) || this.fixed.evidence.size === 0) {return this.value(expr);}
    return { kind: "keyed", entries: entriesOf(this.item.evidence.type).map(({ key }) => ({ key, value: this.fixed.evidence.get(key) ?? { kind: "slot", record: expr, key } })) };
  }

  // The code of a function value the program fixes: a clause or an operation of an installed cap.
  private target({ callee, typeArguments }: CallRef): { readonly code: string; readonly types: readonly Type[]; readonly held?: ReadonlyMap<string, Held> } | undefined {
    if (callee.kind === "var") {
      const clause = this.fixed.held.get(callee.name);
      return clause?.kind === "clause" ? clause : undefined;
    }
    const cap = callee.kind === "slot" && typeArguments.length === 0 ? this.given(callee.record) : undefined;
    const operation = cap === undefined || callee.kind !== "slot" ? undefined : this.copies.caps.of(cap)?.operations.get(callee.key);
    return operation && { ...operation, held: heldBy(this.copies.function(operation.code), operation) };
  }

  private callRef(expr: CallRef): Expr {
    const target = this.target(expr);
    if (target === undefined) {return exprWith(expr, this.to);}
    const { callee: _callee, typeArguments, evidence, arguments: operands, ...call } = expr;
    return this.call({ ...call, kind: "call" }, { item: this.copies.function(target.code), types: [...target.types, ...this.types(typeArguments)], held: target.held, evidence: this.evidence(evidence), operands: operands.map((operand) => this.handed(operand)) });
  }

  private closure(expr: Closure): Expr {
    const { typeArguments, environment = [], alloc, ...kept } = expr;
    const item = this.copies.function(expr.code);
    const [types, values] = [this.types(typeArguments), environment.map((value) => this.handed(value))];
    const fixed = !this.copies.polymorphic.has(item.name) && types.every((type) => closed(type));
    const variables = new Map((item.environment ?? []).flatMap(({ name, type }, index) => isGiven(values[index]) && (fixed || closed(type)) ? [[name, values[index]] as const] : []));
    const rest = values.filter((_value, index) => !variables.has(item.environment?.[index]?.name ?? "")).map((value) => this.record(value));
    return { ...kept, code: this.copies.copy(item, { types: fixed ? types : [], evidence: nothing, variables, held: new Map() }), ...!fixed && { typeArguments: types }, ...rest.length > 0 && { environment: rest }, ...alloc !== undefined && { alloc: this.value(alloc) } };
  }
}

export { FunctionLinker, entriesOf, nothing };
export type { Copies, Fixed, Knowns };
