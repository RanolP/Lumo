import type { BundleTypeEntry, CapabilityInstance, EffectReference, Type, TypeParameter } from "#src/types/type.ts";

const valueKinds: Readonly<ReadonlySet<string>> = new Set(["name", "tag", "tuple", "thunk", "roll", "unroll", "assertValue"]);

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

// Where a type is written, and where its parts are, in the order placedType (stage0/placed-type.ts) lists them. A part the program does not write has
// The place of what holds it.
export interface Place extends Node { readonly parts?: readonly Place[] }
// Where the part is written: the parts a program wrote have a place each, and one it did not the place of the whole.
export const partAt = (place: Place, index: number): Place => place.parts?.[index] ?? { loc: place.loc };
export interface WrittenInstance extends CapabilityInstance, Place {}
export type WrittenEffect = EffectReference & Place;
// The effects, all required at one place.
export const requiredAt = (effects: readonly EffectReference[], loc: Loc): readonly WrittenEffect[] => effects.map(({ kind, name, capability, args }) => ({ kind, ...name === undefined ? {} : { name }, capability, ...args === undefined ? {} : { args }, loc }));
export type WrittenTypeParameter = TypeParameter & Node;

// Its source is the name the program wrote, which LTIR writes as a tag after the renumbered name.
export interface Parameter extends Node {
  readonly name: string;
  readonly source?: string;
  readonly type: Type;
  readonly place?: Place;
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

export interface HandlerCapability extends WrittenInstance {
  readonly entries: readonly BundleEntry[];
}

export interface WithCapability extends WrittenInstance {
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
  | (Node & { readonly kind: "assertValue"; readonly value: Value; readonly type: Type; readonly place?: Place });

export type Comput =
  | (Node & {
    readonly kind: "force";
    readonly value: Value;
  })
  | (Node & { readonly kind: "return"; readonly value: Value })
  | (Node & { readonly kind: "dup"; readonly value: Value })
  | (Node & { readonly kind: "drop"; readonly value: Value })
  | (Node & { readonly kind: "assertComput"; readonly value: Comput; readonly type: Type; readonly place?: Place })
  | (Node & {
    readonly kind: "call";
    // A name callee is a global function, forced implicitly.
    readonly callee: NameValue | Comput;
    readonly typeArguments: readonly Type[];
    readonly places?: readonly Place[];
    readonly capabilityArguments: readonly CapabilityArgument[];
    readonly arguments: readonly Value[];
  })
  | (Node & { readonly kind: "bundleAccess"; readonly bundle: Comput; readonly tag: string })
  | (Node & { readonly kind: "bundle"; readonly entries: readonly BundleEntry[] })
  | (Node & { readonly kind: "function"; readonly aborts: boolean; readonly typeParameters: readonly WrittenTypeParameter[]; readonly effects: readonly WrittenEffect[]; readonly parameters: readonly Parameter[]; readonly result: Type; readonly resultPlace?: Place; readonly body: Comput })
  | (Node & {
    readonly kind: "perform";
    readonly capability: string;
    readonly args?: readonly Type[];
    readonly parts?: readonly Place[];
    readonly tag: string;
    readonly capabilityArguments?: readonly CapabilityArgument[];
    readonly arguments: readonly Value[];
  })
  | (Node & { readonly kind: "let"; readonly name: string; readonly value: Comput; readonly body: Comput })
  | (Node & { readonly kind: "match"; readonly value: Value; readonly cases: readonly MatchCase[] })
  | (Node & { readonly kind: "jump"; readonly name: string; readonly arguments: readonly Value[] })
  | (Node & { readonly kind: "handler"; readonly result: Type; readonly resultPlace?: Place; readonly capabilities: readonly HandlerCapability[] })
  | (Node & { readonly kind: "with"; readonly entries: readonly WithEntry[]; readonly body: Comput })
  | (Node & { readonly kind: "abort"; readonly value: Value });

// A declaration's name is unique in the program; source is the name its module wrote (ltir.typ, 고유 이름).
export interface TypeDeclaration extends Node {
  readonly kind: "typeDeclaration";
  readonly name: string;
  readonly source?: string;
  readonly parameters: readonly WrittenTypeParameter[];
  readonly body: Type;
  readonly place?: Place;
}

// What the fn's inline attribute asks (#src/inline.ts); the optimizer reads it and lowering to LTIR drops it.
export type Inline = "preferred" | "always" | "never";

export interface FunctionDeclaration extends Node {
  readonly kind: "functionDeclaration";
  readonly aborts: boolean;
  readonly inline?: Inline;
  readonly name: string;
  readonly source?: string;
  readonly typeParameters: readonly WrittenTypeParameter[];
  readonly effects: readonly WrittenEffect[];
  readonly parameters: readonly Parameter[];
  readonly result: Type;
  readonly resultPlace?: Place;
  readonly body: Comput;
}

// A cap operation; it is aborting when its type, once aliases expand, is `fn!`, and its handler clause then receives the builtin `Abort`.
export type OperationEntry = BundleTypeEntry & Node & { readonly place?: Place };

export interface CapabilityDeclaration extends Node {
  readonly kind: "capabilityDeclaration";
  readonly name: string;
  readonly source?: string;
  readonly parameters: readonly WrittenTypeParameter[];
  readonly entries: readonly OperationEntry[];
}

export type Declaration = TypeDeclaration | FunctionDeclaration | CapabilityDeclaration;

export interface Program {
  readonly declarations: readonly Declaration[];
}

export type LmirProgram = Program;

export const isValue = (term: Value | Comput): term is Value => valueKinds.has(term.kind);

export type { Cases } from "#src/dispatch.ts";
export type { BundleTypeEntry, CapabilityInstance, CapabilityReference, Capture, EffectReference, FunctionTypeParameter, Shape, Type, TypeParameter, VariableCapture } from "#src/types/type.ts";
export { capturedInstance, changed, isMade, made, numberOf, shapeOf, variableCapture } from "#src/types/type.ts";
export { dispatch } from "#src/dispatch.ts";
