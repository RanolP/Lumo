import type { CapabilityArgument, CapabilityDeclaration, CapabilityInstance, EffectReference, FunctionDeclaration, Node, Parameter, Pattern, Type, TypeDeclaration, TypeParameter, WithCapability } from "#src/syntax.ts";

// Every typed node mirrors its syntax node and adds the type the checker elaborated for it.
interface Typed extends Node {
  readonly type: Type;
}

export type TypedNameValue = Typed & { readonly kind: "name"; readonly name: string };

export type TypedValue =
  | TypedNameValue
  | (Typed & { readonly kind: "tag"; readonly value: string })
  | (Typed & { readonly kind: "tuple"; readonly items: readonly TypedValue[] })
  | (Typed & { readonly kind: "thunk"; readonly body: TypedComput })
  | (Typed & { readonly kind: "roll"; readonly value: TypedValue })
  | (Typed & { readonly kind: "unroll"; readonly value: TypedValue })
  | (Typed & { readonly kind: "assertValue"; readonly value: TypedValue });

export interface TypedMatchCase extends Node {
  readonly pattern: Pattern;
  readonly body: TypedComput;
}

export interface TypedBundleEntry extends Node {
  readonly tag: string;
  readonly value: TypedComput;
}

// `slot` is the cap instance's identity (capabilityKey), under which the runtime installs and finds it.
export interface TypedHandlerCapability extends CapabilityInstance {
  readonly entries: readonly TypedBundleEntry[];
  readonly slot: string;
}

export type TypedWithCapability = WithCapability & { readonly slot: string };

export type TypedComput =
  | (Typed & { readonly kind: "force"; readonly value: TypedValue; readonly mayAbort: boolean; readonly abortOwed?: readonly string[] })
  | (Typed & { readonly kind: "return"; readonly value: TypedValue })
  | (Typed & { readonly kind: "dup"; readonly value: TypedValue })
  | (Typed & { readonly kind: "drop"; readonly value: TypedValue })
  | (Typed & { readonly kind: "assertComput"; readonly value: TypedComput })
  | (Typed & {
    readonly kind: "call";
    // A name callee is a global function, forced implicitly.
    readonly callee: TypedNameValue | TypedComput;
    readonly typeArguments: readonly Type[];
    readonly capabilityArguments: readonly CapabilityArgument[];
    readonly arguments: readonly TypedValue[];
    readonly mayAbort: boolean;
    readonly abortOwed?: readonly string[];
  })
  | (Typed & { readonly kind: "bundleAccess"; readonly bundle: TypedComput; readonly tag: string })
  | (Typed & { readonly kind: "bundle"; readonly entries: readonly TypedBundleEntry[] })
  | (Typed & { readonly kind: "function"; readonly typeParameters: readonly TypeParameter[]; readonly effects: readonly EffectReference[]; readonly parameters: readonly Parameter[]; readonly result: Type; readonly body: TypedComput })
  | (Typed & {
    readonly kind: "perform";
    readonly capability: string;
    readonly args?: readonly Type[];
    // The performed cap instance's identity; absent when the perform goes through a capability variable.
    readonly slot?: string;
    readonly tag: string;
    readonly arguments: readonly TypedValue[];
    readonly operationEffects: readonly EffectReference[];
    // The identities of the unnamed caps in operationEffects, which the operation is handed.
    readonly operationSlots: readonly string[];
    readonly mayAbort: boolean;
    readonly abortOwed?: readonly string[];
  })
  | (Typed & { readonly kind: "let"; readonly name: string; readonly value: TypedComput; readonly body: TypedComput })
  | (Typed & { readonly kind: "match"; readonly value: TypedValue; readonly cases: readonly TypedMatchCase[] })
  | (Typed & { readonly kind: "join"; readonly name: string; readonly parameters: readonly Parameter[]; readonly joinBody: TypedComput; readonly body: TypedComput })
  | (Typed & { readonly kind: "jump"; readonly name: string; readonly arguments: readonly TypedValue[] })
  | (Typed & { readonly kind: "handler"; readonly result: Type; readonly capabilities: readonly TypedHandlerCapability[] })
  // The abortOwed names live outside the body and are dropped when an abort passes through this with.
  | (Typed & { readonly kind: "with"; readonly bindings: readonly TypedWithCapability[]; readonly handler: TypedComput; readonly body: TypedComput; readonly abortOwed?: readonly string[] })
  | (Typed & { readonly kind: "abort"; readonly value: TypedValue });

export interface TypedFunctionDeclaration extends FunctionDeclaration {
  readonly body: TypedComput;
}

export interface TypedProgram {
  readonly declarations: readonly (TypeDeclaration | TypedFunctionDeclaration | CapabilityDeclaration)[];
}
