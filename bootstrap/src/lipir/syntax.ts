// LIPIR (docs/v0.1/lipir.typ): LTIR projected onto what imperative targets share. Functions are first-order and
// Top-level, bodies are statements over reassignable variables, and control flow is structured.

// A pattern a switch case tests its value against; a bind names the part it covers.
export type Pattern =
  | { readonly kind: "bind"; readonly name: string }
  | { readonly kind: "tag"; readonly value: string }
  | { readonly kind: "int"; readonly value: number }
  | { readonly kind: "record"; readonly items: readonly Pattern[] };

export type Expr =
  | { readonly kind: "var"; readonly name: string }
  | { readonly kind: "tag"; readonly value: string }
  // An integer literal of an LTIR integer type; the target fixes its representation.
  | { readonly kind: "int"; readonly value: string; readonly type: string }
  | { readonly kind: "record"; readonly items: readonly Expr[] }
  // A record whose fields are named: an operation bundle, or the evidence a call hands its callee.
  | { readonly kind: "keyed"; readonly entries: readonly { readonly key: string; readonly value: Expr }[] }
  | { readonly kind: "field"; readonly record: Expr; readonly index: number }
  | { readonly kind: "slot"; readonly record: Expr; readonly key: string }
  // A heap cell; a field written `_` is a hole that `fill` writes once.
  | { readonly kind: "new"; readonly value: Expr }
  | { readonly kind: "empty" }
  | { readonly kind: "load"; readonly cell: Expr }
  // The hole at field `index` of a cell built with it empty.
  | { readonly kind: "hole"; readonly cell: Expr; readonly index: number }
  // A function value: a top-level function and the environment it closes over. A function with no environment
  // Takes no environment parameter.
  | { readonly kind: "closure"; readonly code: string; readonly environment?: readonly Expr[] }
  | { readonly kind: "call"; readonly callee: string; readonly evidence: Expr; readonly arguments: readonly Expr[]; readonly aborts: boolean }
  | { readonly kind: "callRef"; readonly callee: Expr; readonly evidence: Expr; readonly arguments: readonly Expr[]; readonly aborts: boolean };

export interface SwitchCase {
  readonly pattern: Pattern;
  readonly body: readonly Stmt[];
}

export type Stmt =
  | { readonly kind: "let"; readonly name: string; readonly value?: Expr }
  | { readonly kind: "assign"; readonly name: string; readonly value: Expr }
  | { readonly kind: "expr"; readonly value: Expr }
  | { readonly kind: "dup"; readonly value: Expr }
  | { readonly kind: "drop"; readonly value: Expr }
  | { readonly kind: "fill"; readonly hole: Expr; readonly value: Expr }
  // The first case whose pattern matches runs; a value no case matches is unreachable.
  | { readonly kind: "switch"; readonly value: Expr; readonly cases: readonly SwitchCase[] }
  | { readonly kind: "loop"; readonly label: string; readonly body: readonly Stmt[] }
  | { readonly kind: "break"; readonly label: string }
  | { readonly kind: "continue"; readonly label: string }
  | { readonly kind: "return"; readonly value: Expr }
  // `boundary` names this catch inside its body; `abort boundary v` leaves it, and `caught` holds v in `handler`.
  | { readonly kind: "catch"; readonly boundary: string; readonly body: readonly Stmt[]; readonly caught: string; readonly handler: readonly Stmt[] }
  | { readonly kind: "abort"; readonly boundary: Expr; readonly value: Expr };

// `environment` lists the variables a closure's environment binds, in order; `evidence` names the evidence record the
// Function is called with (lipir.typ evidence 항목).
export interface LipirFunction {
  readonly name: string;
  readonly environment?: readonly string[];
  readonly evidence: string;
  readonly parameters: readonly string[];
  readonly body: readonly Stmt[];
}

// `exports` maps each LTIR function's name to the function that implements it.
export interface Program {
  readonly functions: readonly LipirFunction[];
  readonly exports: Readonly<ReadonlyMap<string, string>>;
}
