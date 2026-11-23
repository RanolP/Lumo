export interface Loc {
  line: number;
  column: number;
}

export interface Node {
  loc: Loc;
}

export type Type =
  | (Node & { kind: "tag"; value: string })
  | (Node & { kind: "tuple"; items: Type[] })
  | (Node & { kind: "union"; items: Type[] })
  | (Node & { kind: "name"; name: string; args: Type[] })
  | (Node & { kind: "mu"; name: string; body: Type })
  | (Node & { kind: "thunk"; effects: EffectReference[]; computation: Type; captures: string[] })
  | (Node & { kind: "return"; value: Type })
  | (Node & { kind: "function"; effects: EffectReference[]; parameters: Type[]; result: Type })
  | (Node & { kind: "forall"; parameters: TypeParameter[]; body: Type })
  | (Node & { kind: "bundle"; entries: BundleTypeEntry[] })
  | (Node & { kind: "handler"; result: Type; effects: EffectReference[]; capabilities: string[]; captures: string[] });

export type CapabilityReference = Node & {
  capability: string;
  name?: string;
};

export type EffectRowReference = Node & {
  row: string;
};

export type EffectReference = CapabilityReference | EffectRowReference;

export interface TypeParameter extends Node {
  name: string;
  kindAnnotation?: string;
}

export interface BundleTypeEntry extends Node {
  tag: string;
  type: Type;
}

export interface Parameter extends Node {
  name: string;
  type: Type;
}

export type Pattern =
  | (Node & { kind: "capturePattern"; name: string })
  | (Node & { kind: "tagPattern"; value: string })
  | (Node & { kind: "tuplePattern"; items: Pattern[] });

export interface MatchCase extends Node {
  pattern: Pattern;
  body: Expr;
}

export interface BundleEntry extends Node {
  tag: string;
  value: Expr;
}

export interface CapabilityArgument extends Node {
  name: string;
  value: Expr;
}

export interface HandlerCapability extends Node {
  capability: string;
  entries: BundleEntry[];
}

export interface WithCapability extends Node {
  name: string;
  capability: string;
}

export type Expr =
  | (Node & { kind: "name"; name: string })
  | (Node & { kind: "tag"; value: string })
  | (Node & { kind: "tuple"; items: Expr[] })
  | (Node & { kind: "thunk"; body: Expr })
  | (Node & { kind: "roll"; value: Expr })
  | (Node & { kind: "unroll"; value: Expr })
  | (Node & { kind: "force"; value: Expr; mayAbort?: boolean; abortOwed?: string[] })
  | (Node & { kind: "return"; value: Expr })
  | (Node & { kind: "dup"; value: Expr })
  | (Node & { kind: "drop"; value: Expr })
  | (Node & { kind: "assert"; value: Expr; type: Type })
  | (Node & { kind: "call"; callee: Expr; typeArguments: Type[]; capabilityArguments: CapabilityArgument[]; arguments: Expr[]; mayAbort?: boolean; abortOwed?: string[] })
  | (Node & { kind: "bundleAccess"; bundle: Expr; tag: string })
  | (Node & { kind: "bundle"; entries: BundleEntry[] })
  | (Node & { kind: "function"; typeParameters: TypeParameter[]; effects: EffectReference[]; parameters: Parameter[]; result: Type; body: Expr })
  | (Node & { kind: "perform"; capability: string; tag: string; arguments: Expr[]; operationEffects?: EffectReference[]; mayAbort?: boolean; abortOwed?: string[] })
  | (Node & { kind: "let"; name: string; value: Expr; body: Expr })
  | (Node & { kind: "match"; value: Expr; cases: MatchCase[] })
  | (Node & { kind: "join"; name: string; parameters: Parameter[]; joinBody: Expr; body: Expr })
  | (Node & { kind: "jump"; name: string; arguments: Expr[] })
  | (Node & { kind: "handler"; result: Type; capabilities: HandlerCapability[] })
  | (Node & { kind: "with"; bindings: WithCapability[]; handler: Expr; body: Expr })
  | (Node & { kind: "abort"; value: Expr });

export interface TypeDeclaration extends Node {
  kind: "typeDeclaration";
  name: string;
  parameters: TypeParameter[];
  body: Type;
}

export interface FunctionDeclaration extends Node {
  kind: "functionDeclaration";
  name: string;
  typeParameters: TypeParameter[];
  effects: EffectReference[];
  parameters: Parameter[];
  result: Type;
  body: Expr;
}

export interface CapabilityDeclaration extends Node {
  kind: "capabilityDeclaration";
  name: string;
  entries: BundleTypeEntry[];
}

export type Declaration = TypeDeclaration | FunctionDeclaration | CapabilityDeclaration;

export interface Program {
  declarations: Declaration[];
}

export type LmirProgram = Program;
