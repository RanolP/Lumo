import type { Comput, TypeDeclaration } from "#src/syntax.ts";
import type { Expr, LipirFunction, Stmt } from "#src/lipir/syntax.ts";
import type { TypedComput, TypedProgram, TypedValue } from "#src/typing/typed.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { ContextSite } from "#src/lowering/tail-loops.ts";
import type { Evidence } from "#src/effects/demand.ts";
import { handedKey } from "#src/effects/demand.ts";
import { integerRanges } from "#src/types/integers.ts";
import { normalize } from "#src/types/normalize.ts";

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
interface LoopTarget { readonly label: string; readonly parameters: readonly string[]; readonly selector?: { readonly name: string; readonly index: number } }

// A function whose self calls under constructors fill holes: the sites by their self call, and the variable holding the
// Hole the next round fills.
interface TailContext { readonly sites: Readonly<ReadonlyMap<Comput, ContextSite>>; readonly hole: string }

interface Scope { readonly env: Env; readonly loops: Readonly<ReadonlyMap<string, LoopTarget>>; readonly boundary?: Expr; readonly context?: TailContext }

interface At { readonly scope: Scope; readonly dest: Dest }

// Statements to run first, then an expression for the result.
interface Computed { readonly stmts: readonly Stmt[]; readonly expr: Expr }

interface Projection {
  readonly fresh: (prefix: string) => string;
  readonly value: (node: TypedValue, scope: Readonly<Scope>) => Expr;
  readonly comput: (node: TypedComput, at: Readonly<At>) => readonly Stmt[];
  // A computation's result as an expression, or in a variable when it needs control flow.
  readonly bound: (node: TypedComput, scope: Readonly<Scope>, prefix: string) => Computed;
  // Like bound, but the result always sits in a variable.
  readonly named: (node: TypedComput, scope: Readonly<Scope>, prefix: string) => Computed;
  // A top-level function for a body, as a function value closing over the variables it reads.
  readonly lift: (prefix: string, shape: Readonly<Pick<LipirFunction, "parameters" | "evidence" | "body">>) => Expr;
  // How many operands an operation takes.
  readonly arity: (capability: string, tag: string) => number;
}

const controlKinds: ReadonlySet<string> = new Set<Control>(["let", "match", "jump", "with", "abort", "assertComput"]);
const isSimple = (node: TypedComput): node is Simple => !controlKinds.has(node.kind);
const strip = (node: TypedComput): TypedComput => node.kind === "assertComput" ? strip(node.value) : node;

const returned: Dest = { kind: "return" };
const empty: Expr = { kind: "empty" };
const unit: Expr = { kind: "record", items: [] };
const noEvidence: Expr = { kind: "keyed", entries: [] };
const variable = (name: string): Expr => ({ kind: "var", name });
const selectorValue = (index: number): Expr => ({ kind: "int", value: String(index), type: "u32" });

const finish = (dest: Readonly<Dest>, expr: Expr): readonly Stmt[] => {
  if (dest.kind === "return") {return [{ kind: "return", value: expr }];}
  return [{ kind: "assign", name: dest.name, value: expr }, ...dest.exit === undefined ? [] : [{ kind: "break", label: dest.exit } as const]];
};

const integerLiteral = (node: Extract<TypedValue, { readonly kind: "assertValue" }>): Expr | undefined => {
  if (node.type.kind !== "name" || !integerRanges.has(node.type.name) || node.value.kind !== "tag" || !/^-?\d+$/u.test(node.value.value)) {return undefined;}
  return { kind: "int", value: node.value.value, type: node.type.name };
};

// How many operands each operation of each cap takes.
const operationArities = (program: TypedProgram): ReadonlyMap<string, ReadonlyMap<string, number>> => {
  const aliases: Aliases = new Map(program.declarations.filter((declaration): declaration is TypeDeclaration => declaration.kind === "typeDeclaration").map(({ name, parameters, body }) => [name, { parameters, body }]));
  return new Map(program.declarations.flatMap((declaration) => declaration.kind === "capabilityDeclaration"
    ? [[declaration.name, new Map(declaration.entries.map((entry) => {
      const type = normalize(aliases, entry.type);
      return [entry.tag, type.kind === "function" ? type.parameters.length : 0] as const;
    }))] as const]
    : []));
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

// The record a callee, a forced thunk or an operation is handed: its effects' evidence, by the names the callee uses.
const evidenceRecord = (evidence: readonly Evidence[], scope: Readonly<Scope>): Expr => ({ kind: "keyed", entries: evidence.map(({ key, evidence: id }) => ({ key, value: evidenceOf(id, scope) })) });

export { empty, evidenceOf, evidenceRecord, finish, integerLiteral, isSimple, lookup, noEvidence, operationArities, returned, selectorValue, strip, unit, variable };
export type { At, Computed, Controlled, Dest, Env, LoopTarget, Of, Projection, Scope, Simple, TailContext };
