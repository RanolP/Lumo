// Types as a program writes them, each part with its place. A parser builds these, and placed-type.ts reads
// The checker's Type out of one, and the places beside it.
import type { Node } from "#src/syntax.ts";

export type WrittenType =
  // A struct's or enum's tag carries every type argument of its type, so the type's identity holds them; absent means none.
  | (Node & { readonly kind: "tag"; readonly captures?: readonly WrittenCapture[]; readonly value: string; readonly args?: readonly WrittenType[] })
  // Labels, one for each item, name the fields a variant's tuple holds; type identity ignores them.
  | (Node & { readonly kind: "tuple"; readonly captures?: readonly WrittenCapture[]; readonly items: readonly WrittenType[]; readonly labels?: readonly (string | undefined)[]; readonly hidden?: readonly boolean[] })
  | (Node & { readonly kind: "union"; readonly captures?: readonly WrittenCapture[]; readonly items: readonly WrittenType[] })
  | (Node & { readonly kind: "name"; readonly captures?: readonly WrittenCapture[]; readonly name: string; readonly args: readonly WrittenType[] })
  | (Node & { readonly kind: "mu"; readonly captures?: readonly WrittenCapture[]; readonly name: string; readonly body: WrittenType })
  | (Node & { readonly kind: "thunk"; readonly aborts: boolean; readonly effects: readonly WrittenEffectReference[]; readonly computation: WrittenType; readonly captures: readonly WrittenCapture[] })
  | (Node & { readonly kind: "return"; readonly value: WrittenType })
  | (Node & { readonly kind: "function"; readonly aborts: boolean; readonly effects: readonly WrittenEffectReference[]; readonly parameters: readonly WrittenFunctionTypeParameter[]; readonly result: WrittenType })
  | (Node & { readonly kind: "forall"; readonly parameters: readonly WrittenTypeParameter[]; readonly body: WrittenType })
  | (Node & { readonly kind: "bundle"; readonly entries: readonly WrittenBundleTypeEntry[] })
  | (Node & { readonly kind: "handler"; readonly result: WrittenType; readonly effects: readonly WrittenEffectReference[]; readonly capabilities: readonly WrittenCapabilityInstance[]; readonly captures: readonly WrittenCapture[] });

// A cap with its type arguments; a cap declared without type parameters is written without them, so `args` is absent.
export interface WrittenCapabilityInstance extends Node {
  readonly capability: string;
  readonly args?: readonly WrittenType[];
}

// What a capture set names. A program writes a variable in scope: a capability variable, by its name or, for a cap-name
// Variable such as `IntAdd[i32, i32, i32]`, its type arguments too, as a capability argument names the variable it
// Hands; or a value variable, whose captures it stands for. Names never collide, so the binder in scope tells which.
// The checker also opens call and clause scopes, which no program can name. Two captures name one binder exactly when
// Their numbers agree (captureId).
export type WrittenCapture =
  | (Node & { readonly kind: "variable"; readonly name: string; readonly args?: readonly WrittenType[] })
  | (Node & { readonly kind: "scope"; readonly scope: number });

export type WrittenCapabilityReference = WrittenCapabilityInstance & { readonly kind: "capability"; readonly name?: string };
export type WrittenEffectReference = WrittenCapabilityReference;

// A type variable a declaration, function or forall binds. name is unique in its declaration; source is the name the
// Program wrote, which only diagnostics and the human form read.
export interface WrittenTypeParameter extends Node {
  readonly name: string;
  readonly kindAnnotation?: string;
  readonly source?: string;
}

export interface WrittenBundleTypeEntry extends Node {
  readonly tag: string;
  readonly type: WrittenType;
}

// A function type's parameter; a named one can be named in the captures of the types after it. A source binds nothing:
// It is what the program wrote for a cap operation's parameter.
export interface WrittenFunctionTypeParameter { readonly name?: string; readonly source?: string; readonly type: WrittenType }

