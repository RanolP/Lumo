const valueKinds: ReadonlySet<string> = new Set(["name", "tag", "tuple", "thunk", "roll", "unroll"]);

export interface Loc {
  readonly line: number;
  readonly column: number;
}

export interface Node {
  readonly loc: Loc;
}

export type Type =
  | (Node & { readonly kind: "tag"; readonly value: string })
  | (Node & { readonly kind: "tuple"; readonly items: readonly Type[] })
  | (Node & { readonly kind: "union"; readonly items: readonly Type[] })
  | (Node & { readonly kind: "name"; readonly name: string; readonly args: readonly Type[] })
  | (Node & { readonly kind: "mu"; readonly name: string; readonly body: Type })
  | (Node & { readonly kind: "thunk"; readonly effects: readonly EffectReference[]; readonly computation: Type; readonly captures: readonly string[] })
  | (Node & { readonly kind: "return"; readonly value: Type })
  | (Node & { readonly kind: "function"; readonly effects: readonly EffectReference[]; readonly parameters: readonly Type[]; readonly result: Type })
  | (Node & { readonly kind: "forall"; readonly parameters: readonly TypeParameter[]; readonly body: Type })
  | (Node & { readonly kind: "bundle"; readonly entries: readonly BundleTypeEntry[] })
  | (Node & { readonly kind: "handler"; readonly result: Type; readonly effects: readonly EffectReference[]; readonly capabilities: readonly string[]; readonly captures: readonly string[] });

export type CapabilityReference = Node & { readonly kind: "capability"; readonly capability: string; readonly name?: string };
export type EffectRowReference = Node & { readonly kind: "row"; readonly row: string };
export type EffectReference = CapabilityReference | EffectRowReference;

export interface TypeParameter extends Node {
  readonly name: string;
  readonly kindAnnotation?: string;
}

export interface BundleTypeEntry extends Node {
  readonly tag: string;
  readonly type: Type;
}

export interface Parameter extends Node {
  readonly name: string;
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

export interface CapabilityArgument extends Node {
  readonly name: string;
  readonly capability: string;
}

export interface HandlerCapability extends Node {
  readonly capability: string;
  readonly entries: readonly BundleEntry[];
}

export interface WithCapability extends Node {
  readonly name: string;
  readonly capability: string;
}

export type Value =
  | (Node & { readonly kind: "name"; readonly name: string })
  | (Node & { readonly kind: "tag"; readonly value: string })
  | (Node & { readonly kind: "tuple"; readonly items: readonly Value[] })
  | (Node & { readonly kind: "thunk"; readonly body: Comput })
  | (Node & { readonly kind: "roll"; readonly value: Value })
  | (Node & { readonly kind: "unroll"; readonly value: Value })
  | (Node & { readonly kind: "assert"; readonly value: Value; readonly type: Type });

export type Comput =
  | (Node & {
    readonly kind: "force";
    readonly value: Value;
    // Written by the checker until check returns typed trees (infer_v/infer_c/check_v/check_c rewrite)
    mayAbort?: boolean;
    readonly abortOwed?: readonly string[];
  })
  | (Node & { readonly kind: "return"; readonly value: Value })
  | (Node & { readonly kind: "dup"; readonly value: Value })
  | (Node & { readonly kind: "drop"; readonly value: Value })
  | (Node & { readonly kind: "assert"; readonly value: Comput; readonly type: Type })
  | (Node & {
    readonly kind: "call";
    // A value callee is forced implicitly.
    readonly callee: Value | Comput;
    readonly typeArguments: readonly Type[];
    readonly capabilityArguments: readonly CapabilityArgument[];
    readonly arguments: readonly Value[];
    // Written by the checker until check returns typed trees (infer_v/infer_c/check_v/check_c rewrite)
    mayAbort?: boolean;
    readonly abortOwed?: readonly string[];
  })
  | (Node & { readonly kind: "bundleAccess"; readonly bundle: Comput; readonly tag: string })
  | (Node & { readonly kind: "bundle"; readonly entries: readonly BundleEntry[] })
  | (Node & { readonly kind: "function"; readonly typeParameters: readonly TypeParameter[]; readonly effects: readonly EffectReference[]; readonly parameters: readonly Parameter[]; readonly result: Type; readonly body: Comput })
  | (Node & {
    readonly kind: "perform";
    readonly capability: string;
    readonly tag: string;
    readonly arguments: readonly Value[];
    // Written by the checker until check returns typed trees (infer_v/infer_c/check_v/check_c rewrite)
    operationEffects?: readonly EffectReference[];
    // Written by the checker until check returns typed trees (infer_v/infer_c/check_v/check_c rewrite)
    mayAbort?: boolean;
    readonly abortOwed?: readonly string[];
  })
  | (Node & { readonly kind: "let"; readonly name: string; readonly value: Comput; readonly body: Comput })
  | (Node & { readonly kind: "match"; readonly value: Value; readonly cases: readonly MatchCase[] })
  | (Node & { readonly kind: "join"; readonly name: string; readonly parameters: readonly Parameter[]; readonly joinBody: Comput; readonly body: Comput })
  | (Node & { readonly kind: "jump"; readonly name: string; readonly arguments: readonly Value[] })
  | (Node & { readonly kind: "handler"; readonly result: Type; readonly capabilities: readonly HandlerCapability[] })
  | (Node & { readonly kind: "with"; readonly bindings: readonly WithCapability[]; readonly handler: Comput; readonly body: Comput })
  | (Node & { readonly kind: "abort"; readonly value: Value });

export interface TypeDeclaration extends Node {
  readonly kind: "typeDeclaration";
  readonly name: string;
  readonly parameters: readonly TypeParameter[];
  readonly body: Type;
}

export interface FunctionDeclaration extends Node {
  readonly kind: "functionDeclaration";
  readonly name: string;
  readonly typeParameters: readonly TypeParameter[];
  readonly effects: readonly EffectReference[];
  readonly parameters: readonly Parameter[];
  readonly result: Type;
  readonly body: Comput;
}

export interface CapabilityDeclaration extends Node {
  readonly kind: "capabilityDeclaration";
  readonly name: string;
  readonly entries: readonly BundleTypeEntry[];
}

export type Declaration = TypeDeclaration | FunctionDeclaration | CapabilityDeclaration;

export interface Program {
  readonly declarations: readonly Declaration[];
}

export type LmirProgram = Program;

export const isValue = (term: Value | Comput): term is Value => term.kind === "assert" ? isValue(term.value) : valueKinds.has(term.kind);

// For passes that rebuild a tree generically and must hand each slot back its own sort.
export const expectValue = (term: Value | Comput | undefined): Value => {
  if (term !== undefined && isValue(term)) {return term;}
  throw new Error(`internal error: expected a value, found ${term?.kind ?? "nothing"}`);
};

export const expectComput = (term: Value | Comput | undefined): Comput => {
  if (term !== undefined && !isValue(term)) {return term;}
  throw new Error(`internal error: expected a computation, found ${term?.kind ?? "nothing"}`);
};
