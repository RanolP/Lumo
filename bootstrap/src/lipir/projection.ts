import type { Binder, Expr, LipirFunction, Stmt, Type } from "#src/lipir/syntax.ts";
import type { TypedComput, TypedValue } from "#src/typing/typed.ts";
import { integerRanges, integerTag } from "#src/types/integers.ts";
import type { Comput } from "#src/syntax.ts";
import type { ContextSite } from "#src/lowering/tail-loops.ts";
import type { Declared } from "#src/lipir/types.ts";
import type { Evidence } from "#src/effects/demand.ts";
import type { TypeLowering } from "#src/lipir/lower-type.ts";
import { handedKey } from "#src/effects/demand.ts";

// What the parts of the projection LTIR → LIPIR (lipir.typ 투영) share: where a computation's result goes, the joins
// And holes in scope, and the projector the parts call back into.

type Of<Kind extends TypedComput["kind"]> = Extract<TypedComput, { readonly kind: Kind }>;
type Control = "let" | "match" | "jump" | "with" | "abort" | "assertComput";
// A computation that needs no control flow: it becomes statements and an expression.
type Simple = Exclude<TypedComput, { readonly kind: Control }>;
type Controlled = Of<Control>;
type Env = Readonly<ReadonlyMap<string, Expr>>;

// Where a computation's result goes: returned, or assigned to a variable, after which control leaves the loop `exit`
// When the assignment sits inside loops the computation made.
type Dest = { readonly kind: "return" } | { readonly kind: "assign"; readonly name: string; readonly exit?: string };

// A join: the loop it is a case of, the variables its parameters live in, and the case's number when the loop has several.
interface LoopTarget { readonly label: string; readonly parameters: readonly Binder[]; readonly selector?: { readonly name: string; readonly index: number } }

// A function whose self calls under constructors fill holes: the sites by their self call, the variable holding the
// Hole the next round fills, and the type of the function's result, which every hole takes.
interface TailContext { readonly sites: Readonly<ReadonlyMap<Comput, ContextSite>>; readonly hole: string; readonly result: Type }

// What a computation sees: its names, the joins it may jump to, the boundary an abort leaves, its constructor contexts,
// And the type parameters of the function it sits in, which every function lifted out of it takes too. `owed` lists the
// Variables the projection made that an abort out of this frame drops, beside those LTIR owes, and `alloc` is the Alloc
// That functions made here build their environments from when LTIR names none, as a handler's clauses do.
interface Scope { readonly env: Env; readonly loops: Readonly<ReadonlyMap<string, LoopTarget>>; readonly boundary?: Expr; readonly context?: TailContext; readonly typeParameters: readonly string[]; readonly owed?: readonly string[]; readonly alloc?: Expr }

// A function lifted to the top level, before the environment it closes over is known; `own` lists the type parameters it
// Takes after its maker's, over which its closure stays polymorphic, and `alloc` the Alloc its environment is built from.
type Lifted = Readonly<Pick<LipirFunction, "parameters" | "evidence" | "result" | "aborts" | "body">> & { readonly own?: readonly string[]; readonly alloc?: Expr };

interface At { readonly scope: Scope; readonly dest: Dest }

// Statements to run first, then an expression for the result.
interface Computed { readonly stmts: readonly Stmt[]; readonly expr: Expr }

interface Projection {
  // A fresh loop label.
  readonly fresh: (prefix: string) => string;
  // A fresh variable of a type.
  readonly local: (prefix: string, type: Type) => string;
  readonly declarations: Readonly<Declared>;
  readonly lowering: Readonly<TypeLowering>;
  readonly value: (node: TypedValue, scope: Readonly<Scope>) => Expr;
  readonly comput: (node: TypedComput, at: Readonly<At>) => readonly Stmt[];
  // A computation's result as an expression, or in a variable when it needs control flow.
  readonly bound: (node: TypedComput, scope: Readonly<Scope>, prefix: string) => Computed;
  // Like bound, but the result always sits in a variable.
  readonly named: (node: TypedComput, scope: Readonly<Scope>, prefix: string) => Computed;
  // A top-level function for a body, as a function value closing over the variables it reads and taking the type
  // Parameters in scope where it is made.
  readonly lift: (prefix: string, shape: Lifted, typeParameters: readonly string[]) => Expr;
}

const controlKinds: ReadonlySet<string> = new Set<Control>(["let", "match", "jump", "with", "abort", "assertComput"]);
const isSimple = (node: TypedComput): node is Simple => !controlKinds.has(node.kind);
const strip = (node: TypedComput): TypedComput => node.kind === "assertComput" ? strip(node.value) : node;

const returned: Dest = { kind: "return" };
const empty: Expr = { kind: "empty" };
const unit: Expr = { kind: "record", items: [] };
const noEvidence: Expr = { kind: "keyed", entries: [] };
const variable = (name: string): Expr => ({ kind: "var", name });
// A loop over several joins selects the case to run with a u32.
const selectorType: Type = { kind: "int", name: "u32" };
const selectorValue = (index: number): Expr => ({ kind: "int", value: String(index), type: "u32" });

const finish = (dest: Readonly<Dest>, expr: Expr): readonly Stmt[] => {
  if (dest.kind === "return") {return [expr.kind === "call" || expr.kind === "callRef" ? { kind: "tailcall", value: expr } : { kind: "return", value: expr }];}
  return [{ kind: "assign", name: dest.name, value: expr }, ...dest.exit === undefined ? [] : [{ kind: "break", label: dest.exit } as const]];
};

const integerLiteral = (node: Extract<TypedValue, { readonly kind: "assertValue" }>): Expr | undefined => {
  if (node.type.kind !== "name" || !integerRanges.has(node.type.name) || node.value.kind !== "tag" || integerTag(node.value.value) === undefined) {return undefined;}
  return { kind: "int", value: node.value.value, type: node.type.name };
};

const lookup = (scope: Readonly<Scope>, name: string): Expr => {
  const found = scope.env.get(name);
  if (found === undefined) {throw new Error(`internal error: unbound ${name}`);}
  return found;
};

// Evidence is a with's installed instance, or a slot of the record the enclosing function was called with.
const evidenceOf = (id: string, scope: Readonly<Scope>): Expr => {
  const key = handedKey(id);
  if (key === undefined) {return lookup(scope, `evidence:${id}`);}
  return scope.env.get(key) ?? { kind: "slot", record: lookup(scope, "$capabilities"), key };
};

// The variables an abort out of a computation drops: the owed LTIR names that are variables here, and the ones the
// Projection made.
const owedOf = (names: readonly string[] | undefined, scope: Readonly<Scope>): readonly string[] => [...(names ?? []).flatMap((name) => {
  const found = scope.env.get(name);
  return found?.kind === "var" ? [found.name] : [];
}), ...scope.owed ?? []];

// The record a callee, a forced thunk or an operation is handed: its effects' evidence, by the names the callee uses.
const evidenceRecord = (evidence: readonly Evidence[], scope: Readonly<Scope>): Expr => ({ kind: "keyed", entries: evidence.map(({ key, evidence: id }) => ({ key, value: evidenceOf(id, scope) })) });

export { empty, evidenceOf, owedOf, evidenceRecord, finish, integerLiteral, isSimple, lookup, noEvidence, returned, selectorType, selectorValue, strip, unit, variable };
export type { At, Computed, Controlled, Dest, Env, Lifted, LoopTarget, Of, Projection, Scope, Simple, TailContext };
