const valueKinds: Readonly<ReadonlySet<string>> = new Set(["name", "tag", "tuple", "thunk", "roll", "unroll", "assertValue"]);

interface Kinded { readonly kind: string }

// A place in source: a line and a column, where the line counts from the first line of the anchor, the top-level
// Declaration the place is in, when there is one (tooling.typ, 위치), and from the module's first line otherwise. In
// LMIR an anchor also names its module, as `module declaration`, and a module alone stands for its first line.
export interface Loc {
  readonly line: number;
  readonly column: number;
  readonly anchor?: string;
}

export interface Node {
  readonly loc: Loc;
}

export type Type =
  // A struct's or enum's tag carries every type argument of its type, so the type's identity holds them; absent means none.
  | (Node & { readonly kind: "tag"; readonly captures?: readonly Capture[]; readonly value: string; readonly args?: readonly Type[] })
  // Labels, one for each item, name the fields a variant's tuple holds; type identity ignores them.
  | (Node & { readonly kind: "tuple"; readonly captures?: readonly Capture[]; readonly items: readonly Type[]; readonly labels?: readonly (string | undefined)[]; readonly hidden?: readonly boolean[] })
  | (Node & { readonly kind: "union"; readonly captures?: readonly Capture[]; readonly items: readonly Type[] })
  | (Node & { readonly kind: "name"; readonly captures?: readonly Capture[]; readonly name: string; readonly args: readonly Type[] })
  | (Node & { readonly kind: "mu"; readonly captures?: readonly Capture[]; readonly name: string; readonly body: Type })
  | (Node & { readonly kind: "thunk"; readonly aborts: boolean; readonly effects: readonly EffectReference[]; readonly computation: Type; readonly captures: readonly Capture[] })
  | (Node & { readonly kind: "return"; readonly value: Type })
  | (Node & { readonly kind: "function"; readonly aborts: boolean; readonly effects: readonly EffectReference[]; readonly parameters: readonly FunctionTypeParameter[]; readonly result: Type })
  | (Node & { readonly kind: "forall"; readonly parameters: readonly TypeParameter[]; readonly body: Type })
  | (Node & { readonly kind: "bundle"; readonly entries: readonly BundleTypeEntry[] })
  | (Node & { readonly kind: "handler"; readonly result: Type; readonly effects: readonly EffectReference[]; readonly capabilities: readonly CapabilityInstance[]; readonly captures: readonly Capture[] });

// A cap with its type arguments; a cap declared without type parameters is written without them, so `args` is absent.
export interface CapabilityInstance extends Node {
  readonly capability: string;
  readonly args?: readonly Type[];
}

// What a capture set names. A program writes a variable in scope: a capability variable, by its name or, for a cap-name
// Variable such as `IntAdd[i32, i32, i32]`, its type arguments too, as a capability argument names the variable it
// Hands; or a value variable, whose captures it stands for. Names never collide, so the binder in scope tells which.
// The checker also opens call and clause scopes, which no program can name. Two captures name one binder exactly when
// Their numbers agree (captureId).
export type Capture =
  | (Node & { readonly kind: "variable"; readonly name: string; readonly args?: readonly Type[] })
  | (Node & { readonly kind: "scope"; readonly scope: number });
export type VariableCapture = Extract<Capture, { readonly kind: "variable" }>;

// The capture that names the capability variable a cap instance names, and back.
export const variableCapture = (instance: CapabilityInstance): VariableCapture => instance.args === undefined ? { kind: "variable", name: instance.capability, loc: instance.loc } : { kind: "variable", name: instance.capability, args: instance.args, loc: instance.loc };
export const capturedInstance = (capture: VariableCapture): CapabilityInstance => capture.args === undefined ? { capability: capture.name, loc: capture.loc } : { capability: capture.name, args: capture.args, loc: capture.loc };


export type CapabilityReference = CapabilityInstance & { readonly kind: "capability"; readonly name?: string };
export type EffectReference = CapabilityReference;

// A type variable a declaration, function or forall binds. name is unique in its declaration; source is the name the
// Program wrote, which only diagnostics and the human form read.
export interface TypeParameter extends Node {
  readonly name: string;
  readonly kindAnnotation?: string;
  readonly source?: string;
}

export interface BundleTypeEntry extends Node {
  readonly tag: string;
  readonly type: Type;
}

// A function type's parameter; a named one can be named in the captures of the types after it. A source binds nothing:
// It is what the program wrote for a cap operation's parameter.
export interface FunctionTypeParameter { readonly name?: string; readonly source?: string; readonly type: Type }

// Its source is the name the program wrote, which LTIR writes as a tag after the renumbered name.
export interface Parameter extends Node {
  readonly name: string;
  readonly source?: string;
  readonly type: Type;
}

export type Pattern =
  | (Node & { readonly kind: "capturePattern"; readonly name: string })
  | (Node & { readonly kind: "tagPattern"; readonly value: string })
  | (Node & { readonly kind: "tuplePattern"; readonly items: readonly Pattern[] });

export interface MatchCase extends Node {
  readonly pattern: Pattern;
  readonly body: Comput;
}

export interface BundleEntry extends Node {
  readonly tag: string;
  readonly value: Comput;
}

// A capability a call or perform hands, `{target: { variable }}`: the target is the effect it fills, a named effect by
// Its name, an unnamed one by its instance (`{Log}` is `{Log: Log}`); the variable is the capability variable handed,
// Named by its name or, for an unnamed effect's variable, by its written instance.
export interface CapabilityArgument extends Node {
  readonly target: CapabilityInstance;
  readonly variable: CapabilityInstance;
}

export interface HandlerCapability extends CapabilityInstance {
  readonly entries: readonly BundleEntry[];
}

export interface WithCapability extends CapabilityInstance {
  readonly name: string;
}

// One binding of a with block: a handler naming the caps it provides, or a join point. The bindings of one block share its scope and see each other.
export interface WithHandler extends Node {
  readonly kind: "handlerEntry";
  readonly bindings: readonly WithCapability[];
  readonly handler: Comput;
}

export interface WithJoin extends Node {
  readonly kind: "joinEntry";
  readonly name: string;
  readonly parameters: readonly Parameter[];
  readonly joinBody: Comput;
}

export type WithEntry = WithHandler | WithJoin;

export type NameValue = Node & { readonly kind: "name"; readonly name: string };

export type Value =
  | NameValue
  | (Node & { readonly kind: "tag"; readonly value: string })
  | (Node & { readonly kind: "tuple"; readonly items: readonly Value[] })
  | (Node & { readonly kind: "thunk"; readonly body: Comput })
  | (Node & { readonly kind: "roll"; readonly value: Value })
  | (Node & { readonly kind: "unroll"; readonly value: Value })
  | (Node & { readonly kind: "assertValue"; readonly value: Value; readonly type: Type });

export type Comput =
  | (Node & {
    readonly kind: "force";
    readonly value: Value;
  })
  | (Node & { readonly kind: "return"; readonly value: Value })
  | (Node & { readonly kind: "dup"; readonly value: Value })
  | (Node & { readonly kind: "drop"; readonly value: Value })
  | (Node & { readonly kind: "assertComput"; readonly value: Comput; readonly type: Type })
  | (Node & {
    readonly kind: "call";
    // A name callee is a global function, forced implicitly.
    readonly callee: NameValue | Comput;
    readonly typeArguments: readonly Type[];
    readonly capabilityArguments: readonly CapabilityArgument[];
    readonly arguments: readonly Value[];
  })
  | (Node & { readonly kind: "bundleAccess"; readonly bundle: Comput; readonly tag: string })
  | (Node & { readonly kind: "bundle"; readonly entries: readonly BundleEntry[] })
  | (Node & { readonly kind: "function"; readonly aborts: boolean; readonly typeParameters: readonly TypeParameter[]; readonly effects: readonly EffectReference[]; readonly parameters: readonly Parameter[]; readonly result: Type; readonly body: Comput })
  | (Node & {
    readonly kind: "perform";
    readonly capability: string;
    readonly args?: readonly Type[];
    readonly tag: string;
    readonly capabilityArguments?: readonly CapabilityArgument[];
    readonly arguments: readonly Value[];
  })
  | (Node & { readonly kind: "let"; readonly name: string; readonly value: Comput; readonly body: Comput })
  | (Node & { readonly kind: "match"; readonly value: Value; readonly cases: readonly MatchCase[] })
  | (Node & { readonly kind: "jump"; readonly name: string; readonly arguments: readonly Value[] })
  | (Node & { readonly kind: "handler"; readonly result: Type; readonly capabilities: readonly HandlerCapability[] })
  | (Node & { readonly kind: "with"; readonly entries: readonly WithEntry[]; readonly body: Comput })
  | (Node & { readonly kind: "abort"; readonly value: Value });

// A declaration's name is unique in the program; source is the name its module wrote (ltir.typ, 고유 이름).
export interface TypeDeclaration extends Node {
  readonly kind: "typeDeclaration";
  readonly name: string;
  readonly source?: string;
  readonly parameters: readonly TypeParameter[];
  readonly body: Type;
}

// What the fn's inline attribute asks (#src/inline.ts); the optimizer reads it and lowering to LTIR drops it.
export type Inline = "preferred" | "always" | "never";

export interface FunctionDeclaration extends Node {
  readonly kind: "functionDeclaration";
  readonly aborts: boolean;
  readonly inline?: Inline;
  readonly name: string;
  readonly source?: string;
  readonly typeParameters: readonly TypeParameter[];
  readonly effects: readonly EffectReference[];
  readonly parameters: readonly Parameter[];
  readonly result: Type;
  readonly body: Comput;
}

// A cap operation; it is aborting when its type, once aliases expand, is `fn!`, and its handler clause then receives the builtin `Abort`.
export type OperationEntry = BundleTypeEntry;

export interface CapabilityDeclaration extends Node {
  readonly kind: "capabilityDeclaration";
  readonly name: string;
  readonly source?: string;
  readonly parameters: readonly TypeParameter[];
  readonly entries: readonly OperationEntry[];
}

export type Declaration = TypeDeclaration | FunctionDeclaration | CapabilityDeclaration;

export interface Program {
  readonly declarations: readonly Declaration[];
}

export type LmirProgram = Program;

export const isValue = (term: Value | Comput): term is Value => valueKinds.has(term.kind);

// One handler per node kind; the mapped type makes a table that misses a kind fail to compile.
export type Cases<Union extends Kinded, Result> = { readonly [Kind in Union["kind"]]: (node: Extract<Union, { readonly kind: Kind }>) => Result };

export const dispatch = <Union extends Kinded, Kind extends Union["kind"], Result>(node: Extract<Union, { readonly kind: Kind }>, cases: Pick<Cases<Union, Result>, Kind>): Result => cases[node.kind](node);

