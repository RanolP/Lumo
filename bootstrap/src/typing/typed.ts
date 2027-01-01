import type { CapabilityArgument, CapabilityDeclaration, CapabilityInstance, CapabilityReference, EffectReference, FunctionDeclaration, Node, Parameter, Pattern, Type, TypeDeclaration, WithCapability, WrittenEffect, WrittenInstance, WrittenTypeParameter } from "#src/syntax.ts";
import type { EvidenceSource, Installation } from "#src/effects/evidence.ts";
import type { Evidence } from "#src/effects/demand.ts";

// Every typed node mirrors its syntax node and adds the type the checker elaborated for it.
interface Typed extends Node {
  readonly type: Type;
}

export type TypedNameValue = Typed & { readonly kind: "name"; readonly name: string };

export type TypedValue =
  | TypedNameValue
  | (Typed & { readonly kind: "tag"; readonly value: string })
  | (Typed & { readonly kind: "tuple"; readonly items: readonly TypedValue[] })
  // A thunk that captures anything and a roll of a value with a payload build a heap cell from the Alloc evidence `allocator` is.
  | (Typed & { readonly kind: "thunk"; readonly body: TypedComput; readonly receives: readonly CapabilityReference[]; readonly allocator?: EvidenceSource })
  | (Typed & { readonly kind: "roll"; readonly value: TypedValue; readonly allocator?: EvidenceSource })
  | (Typed & { readonly kind: "unroll"; readonly value: TypedValue })
  // An assertion's type as written, which may name values, beside the type it stands for where it is written.
  | (Typed & { readonly kind: "assertValue"; readonly value: TypedValue; readonly written: Type });

export interface TypedMatchCase extends Node {
  readonly pattern: Pattern;
  readonly body: TypedComput;
}

// Where a handler clause's own effect `requirement` gets its evidence: from the performer's operation effects, the one the
// Cap declaration writes as `operation`, or from the with that installs the handler, by position in the handler's
// Required effects.
export interface ClauseEvidence {
  readonly requirement: EffectReference;
  readonly operation?: CapabilityInstance;
  readonly required?: number;
}

export interface TypedBundleEntry extends Node {
  readonly tag: string;
  readonly value: TypedComput;
  readonly clauseEvidence?: readonly ClauseEvidence[];
}

// A handler's capabilities are positional: the with names each by the position its handler type lists the instance at.
export interface TypedHandlerCapability extends WrittenInstance {
  readonly entries: readonly TypedBundleEntry[];
}

// `installation` is the installed instance the variable stands for.
export type TypedWithCapability = WithCapability & { readonly installation: Installation };

export type TypedCapabilityArgument = CapabilityArgument & { readonly evidence: EvidenceSource; readonly parameter: boolean };

// The instances the handler installs, and the evidence of the effects its clauses require, in order.
export interface TypedWithHandler extends Node {
  readonly kind: "handlerEntry";
  readonly bindings: readonly TypedWithCapability[];
  readonly instances: readonly Installation[];
  readonly required: readonly EvidenceSource[];
  readonly handler: TypedComput;
}

export interface TypedWithJoin extends Node {
  readonly kind: "joinEntry";
  readonly name: string;
  readonly parameters: readonly Parameter[];
  readonly joinBody: TypedComput;
}

export type TypedWithEntry = TypedWithHandler | TypedWithJoin;

export type TypedComput =
  | (Typed & { readonly kind: "force"; readonly value: TypedValue; readonly evidence: readonly Evidence[]; readonly mayAbort: boolean; readonly abortOwed?: readonly string[] })
  | (Typed & { readonly kind: "return"; readonly value: TypedValue })
  | (Typed & { readonly kind: "dup"; readonly value: TypedValue })
  | (Typed & { readonly kind: "drop"; readonly value: TypedValue })
  | (Typed & { readonly kind: "assertComput"; readonly value: TypedComput; readonly written: Type })
  | (Typed & {
    readonly kind: "call";
    // A name callee is a global function, forced implicitly.
    readonly callee: TypedNameValue | TypedComput;
    readonly typeArguments: readonly Type[];
    // Each argument carries the evidence it resolves to in the caller, as a perform does, so a clause's named requirement, which is no variable, is passed too.
    readonly capabilityArguments: readonly TypedCapabilityArgument[];
    readonly arguments: readonly TypedValue[];
    // The callee's effects, by the callee's names, resolved at the call's written type arguments in the caller's scope.
    readonly evidence: readonly Evidence[];
    readonly mayAbort: boolean;
    readonly abortOwed?: readonly string[];
  })
  | (Typed & { readonly kind: "bundleAccess"; readonly bundle: TypedComput; readonly tag: string })
  | (Typed & { readonly kind: "bundle"; readonly entries: readonly TypedBundleEntry[] })
  | (Typed & { readonly kind: "function"; readonly aborts: boolean; readonly typeParameters: readonly WrittenTypeParameter[]; readonly effects: readonly WrittenEffect[]; readonly receives: readonly CapabilityReference[]; readonly parameters: readonly Parameter[]; readonly result: Type; readonly body: TypedComput })
  | (Typed & {
    readonly kind: "perform";
    readonly capability: string;
    readonly args?: readonly Type[];
    // The evidence of the performed instance; absent when the perform goes through a capability variable.
    readonly evidence?: EvidenceSource;
    readonly tag: string;
    readonly arguments: readonly TypedValue[];
    readonly operationEffects: readonly EffectReference[];
    // The operation's effects, by the cap declaration's names, resolved in the performer's scope.
    readonly operationEvidence: readonly Evidence[];
    readonly mayAbort: boolean;
    readonly abortOwed?: readonly string[];
  })
  | (Typed & { readonly kind: "let"; readonly name: string; readonly value: TypedComput; readonly body: TypedComput })
  | (Typed & { readonly kind: "match"; readonly value: TypedValue; readonly cases: readonly TypedMatchCase[] })
  | (Typed & { readonly kind: "jump"; readonly name: string; readonly arguments: readonly TypedValue[] })
  | (Typed & { readonly kind: "handler"; readonly result: Type; readonly capabilities: readonly TypedHandlerCapability[]; readonly allocator?: EvidenceSource })
  // The abortOwed names live outside the body and are dropped when an abort passes through this with.
  | (Typed & { readonly kind: "with"; readonly entries: readonly TypedWithEntry[]; readonly body: TypedComput; readonly abortOwed?: readonly string[] })
  | (Typed & { readonly kind: "abort"; readonly value: TypedValue });

export interface TypedFunctionDeclaration extends FunctionDeclaration {
  readonly body: TypedComput;
  // The instances the function takes evidence for in its evidence record: its unnamed requirements, once each.
  readonly receives: readonly CapabilityReference[];
}

export interface TypedProgram {
  readonly declarations: readonly (TypeDeclaration | TypedFunctionDeclaration | CapabilityDeclaration)[];
}
