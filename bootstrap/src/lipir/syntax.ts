// LIPIR (docs/v0.1/lipir.typ): LTIR projected onto what imperative targets share. Functions are first-order and
// Top-level, bodies are statements over reassignable variables, and control flow is structured.

// LIPIR's types (lipir.typ 값과 타입). Effects and capabilities are gone: a cap is a nominal record of its operations, and
// The evidence a function takes is a keyed record of caps. Capture sets are erased.
export type Type =
  | { readonly kind: "int"; readonly name: string }
  | { readonly kind: "float"; readonly name: string }
  | { readonly kind: "builtin"; readonly name: string }
  // The type of a computation that never returns, which every type accepts.
  | { readonly kind: "never" }
  // A type parameter, or the name a cell type binds for itself.
  | { readonly kind: "var"; readonly name: string }
  // A type the program declares, at its arguments.
  | { readonly kind: "named"; readonly name: string; readonly args: readonly Type[] }
  | { readonly kind: "tag"; readonly value: string }
  // A variant's record names the fields after its tag, when the declaration names them.
  | { readonly kind: "record"; readonly items: readonly Type[]; readonly labels?: readonly (string | undefined)[]; readonly hidden?: readonly boolean[] }
  | { readonly kind: "union"; readonly items: readonly Type[] }
  // A heap cell; inside its body, `name` stands for the cell type itself.
  | { readonly kind: "cell"; readonly name?: string; readonly body: Type }
  | { readonly kind: "keyed"; readonly entries: readonly KeyedType[]; readonly evidence?: true }
  | { readonly kind: "cap"; readonly name: string; readonly args: readonly Type[] }
  | { readonly kind: "fn"; readonly evidence: Type; readonly parameters: readonly Type[]; readonly result: Type; readonly aborts: boolean }
  | { readonly kind: "forall"; readonly parameters: readonly string[]; readonly body: Type }
  // The boundary of a catch whose abort carries a value of type `value`.
  | { readonly kind: "boundary"; readonly value: Type }
  // An empty field a fill writes once with a value of type `value`.
  | { readonly kind: "hole"; readonly value: Type }
  // The memory of a cell of type `cell` that its last owner gave up, or nothing when others still held the cell.
  | { readonly kind: "token"; readonly cell: Type };

export interface KeyedType { readonly key: string; readonly type: Type }

// A pattern a switch case tests its value against; a bind names the part it covers.
export type Pattern =
  | { readonly kind: "bind"; readonly name: string; readonly type: Type }
  | { readonly kind: "tag"; readonly value: string }
  | { readonly kind: "int"; readonly value: string; readonly type: string }
  | { readonly kind: "record"; readonly items: readonly Pattern[] };

export type Expr =
  | { readonly kind: "var"; readonly name: string }
  // A cap the linked program fixes (lipir.typ 정적 연결): the platform's, by the key of the evidence it is given as.
  | { readonly kind: "given"; readonly key: string; readonly type: Type }
  // A `text` tag is a String literal, never a variant's tag.
  | { readonly kind: "tag"; readonly value: string; readonly text?: true }
  // An integer literal of an LTIR integer type; the target fixes its representation.
  | { readonly kind: "int"; readonly value: string; readonly type: string }
  // A float type's value, as its tag spells it (ltir.typ).
  | { readonly kind: "float"; readonly value: string; readonly type: string }
  // A `variant` record builds a variant, its tag first; where no type says so, a target tells it from a tuple by this.
  | { readonly kind: "record"; readonly items: readonly Expr[]; readonly variant?: true }
  // A record whose fields are named: an operation bundle, or the evidence a call hands its callee. A `local` one that
  // Stands for a cap is a frame cell (lipir.typ 프레임 셀).
  | { readonly kind: "keyed"; readonly entries: readonly { readonly key: string; readonly value: Expr }[]; readonly local?: boolean }
  | { readonly kind: "field"; readonly record: Expr; readonly index: number }
  | { readonly kind: "slot"; readonly record: Expr; readonly key: string }
  // A heap cell of type `type`, built from the Alloc `alloc`, or the runtime's when it names none, in the token `reuse`
  // Holds when it holds memory; a field written `_` is a hole that `fill` writes once. A `local` cell is a frame cell
  // (lipir.typ 프레임 셀): the frame holds it, and its last drop gives up only what it holds.
  | { readonly kind: "new"; readonly type: Type; readonly value: Expr; readonly reuse?: Expr; readonly alloc?: Expr; readonly local?: boolean }
  | { readonly kind: "empty" }
  // What a cell holds; `load` reads a cell the function keeps, and `unroll` gives the cell up for what it holds.
  | { readonly kind: "load"; readonly cell: Expr }
  | { readonly kind: "unroll"; readonly cell: Expr }
  // The hole at field `index` of a cell built with it empty, which takes a value of type `type`.
  // `tag` is the tag of the variant the cell holds, when it holds one.
  | { readonly kind: "hole"; readonly cell: Expr; readonly index: number; readonly type: Type; readonly tag?: string }
  // A function value: a top-level function at type arguments and the environment it closes over. A function with no
  // Environment takes no environment parameter; one with type parameters and no type arguments stays polymorphic. Its
  // Environment is a cell built from the Alloc `alloc`, or the runtime's, or a frame cell when it is `local`.
  | { readonly kind: "closure"; readonly code: string; readonly typeArguments?: readonly Type[]; readonly environment?: readonly Expr[]; readonly alloc?: Expr; readonly local?: boolean }
  // A call that aborts drops the variables `owed` names on its way out of the innermost catch or the function. An operand
  // Whose position `read` lists is only read: whoever calls still holds it after the call (lipir.typ 읽기만 하는 값).
  | { readonly kind: "call"; readonly callee: string; readonly typeArguments: readonly Type[]; readonly evidence: Expr; readonly arguments: readonly Expr[]; readonly aborts: boolean; readonly owed?: readonly string[]; readonly read?: readonly number[] }
  | { readonly kind: "callRef"; readonly callee: Expr; readonly typeArguments: readonly Type[]; readonly evidence: Expr; readonly arguments: readonly Expr[]; readonly aborts: boolean; readonly owed?: readonly string[]; readonly read?: readonly number[] };

export interface SwitchCase {
  readonly pattern: Pattern;
  readonly body: readonly Stmt[];
}

export type Stmt =
  | { readonly kind: "let"; readonly name: string; readonly type: Type; readonly value?: Expr }
  | { readonly kind: "assign"; readonly name: string; readonly value: Expr }
  | { readonly kind: "expr"; readonly value: Expr }
  | { readonly kind: "dup"; readonly value: Expr }
  | { readonly kind: "drop"; readonly value: Expr }
  // `drop` and `unroll` that keep the cell's memory in the token `token` when they gave up its last reference
  // (lipir.typ 재사용).
  | { readonly kind: "dropReuse"; readonly token: string; readonly value: Expr }
  | { readonly kind: "unrollReuse"; readonly name: string; readonly type: Type; readonly cell: Expr; readonly token: string }
  | { readonly kind: "fill"; readonly hole: Expr; readonly value: Expr }
  // The first case whose pattern matches runs; a value no case matches is unreachable. A switch takes its value apart; one
  // That only `reads` it leaves it whole, and its binds name the parts where they are.
  | { readonly kind: "switch"; readonly reads?: true; readonly value: Expr; readonly cases: readonly SwitchCase[] }
  // The only case of a switch, whose binds the rest of the block sees.
  | { readonly kind: "parts"; readonly reads?: true; readonly value: Expr; readonly pattern: Pattern }
  | { readonly kind: "loop"; readonly label: string; readonly body: readonly Stmt[] }
  | { readonly kind: "break"; readonly label: string }
  | { readonly kind: "continue"; readonly label: string }
  | { readonly kind: "return"; readonly value: Expr }
  // Returns what the call returns without keeping this frame (WebAssembly's `return_call`); never inside a catch body,
  // Whose frame must stay to catch an abort.
  | { readonly kind: "tailcall"; readonly value: Extract<Expr, { readonly kind: "call" | "callRef" }> }
  // `boundary` names this catch inside its body; `abort boundary v` leaves it, and `caught` holds v, of type `type`, in
  // `handler`. An abort to another boundary drops the variables `owed` names, declared outside the catch, as it passes.
  | { readonly kind: "catch"; readonly boundary: string; readonly type: Type; readonly body: readonly Stmt[]; readonly caught: string; readonly handler: readonly Stmt[]; readonly owed?: readonly string[] }
  | { readonly kind: "abort"; readonly boundary: Expr; readonly value: Expr };

// A borrowed parameter is one the function does not own: its caller keeps it, and the function drops it on every way out
// (lipir.typ 소유).
// `key` is the evidence key of the requirement a cap parameter stands for, by which whoever gives the caps of evidence
// Gives it too.
export interface Binder { readonly name: string; readonly type: Type; readonly borrowed?: boolean; readonly key?: string }

// `environment` lists the variables a closure's environment binds, in order; `evidence` names the evidence record the
// Function is called with (lipir.typ evidence 항목). A function lifted out of another takes its maker's type parameters.
export interface LipirFunction {
  readonly name: string;
  readonly typeParameters: readonly string[];
  readonly environment?: readonly Binder[];
  readonly evidence: Binder;
  readonly parameters: readonly Binder[];
  readonly result: Type;
  // Whether calling it may abort to a boundary outside it.
  readonly aborts: boolean;
  readonly body: readonly Stmt[];
}

export interface TypeDeclaration { readonly name: string; readonly parameters: readonly string[]; readonly body: Type }

// A cap: the type of each operation's slot, a function of the performer's evidence and the operands.
export interface CapDeclaration { readonly name: string; readonly parameters: readonly string[]; readonly operations: readonly KeyedType[] }

// `exports` maps each LTIR function's name to the function that implements it.
export interface Program {
  readonly types: readonly TypeDeclaration[];
  readonly caps: readonly CapDeclaration[];
  readonly functions: readonly LipirFunction[];
  readonly exports: Readonly<ReadonlyMap<string, string>>;
}
