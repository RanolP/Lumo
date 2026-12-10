import type { CSignature, CType, CTypes } from "#src/target/c-types.ts";
import type { CapabilityDeclaration, Comput } from "#src/syntax.ts";
import type { TypedComput, TypedFunctionDeclaration, TypedValue } from "#src/typing/typed.ts";
import type { ContextSite } from "#src/lowering/tail-loops.ts";

export type Term = TypedValue | TypedComput;
export type TermOf<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;
export interface CValue { readonly expression: string; readonly type: CType; readonly constant?: boolean }
export interface Emitted { readonly lines: readonly string[]; readonly value: CValue }
export interface FunctionInfo { readonly name: string; readonly declaration: TypedFunctionDeclaration; readonly type: CType }
export interface LoopTarget { readonly label: string; readonly parameters: readonly CValue[]; readonly open: number; readonly reuseOpen: number }
export interface ReuseToken { readonly expression: string; readonly layout: string; readonly abortLabel: string | undefined }
export interface OperationInfo { readonly type: CType; readonly slot: string; readonly capture: string }
export interface CapabilityInfo { readonly declaration: CapabilityDeclaration; readonly operations: Readonly<ReadonlyMap<string, OperationInfo>> }
export interface CProgram {
  readonly capabilities: Readonly<ReadonlyMap<string, CapabilityInfo>>;
  readonly fresh: Readonly<CTypes>["fresh"];
  readonly types: Readonly<CTypes>;
  readonly functions: Readonly<ReadonlyMap<string, FunctionInfo>>;
  readonly definitions: readonly string[];
  readonly define: (...definitions: readonly string[]) => void;
  readonly emitTerm: (node: Term, scope: Readonly<CScope>, expected?: CType) => Emitted;
}
// A function that fills constructor contexts in place: its context sites, and the variable that points at the hole the
// Next round fills, at first the function's result.
export interface TailContext { readonly sites: Readonly<ReadonlyMap<Comput, ContextSite>>; readonly hole: string }
export interface CScope {
  readonly program: Readonly<CProgram>;
  readonly environment: Readonly<ReadonlyMap<string, CValue>>;
  readonly capabilities: Readonly<ReadonlyMap<string, CValue>>;
  readonly witnesses: Readonly<ReadonlyMap<string, string>>;
  readonly loops: Readonly<ReadonlyMap<string, LoopTarget>>;
  readonly result: CType;
  readonly boundary: string;
  readonly abortType?: CType;
  readonly abortLabel?: string;
  readonly installed: readonly CValue[];
  readonly captured: Readonly<ReadonlySet<string>>;
  readonly frame: readonly CValue[];
  readonly reuse: { readonly tokens: readonly ReuseToken[]; readonly add: (token: ReuseToken) => ReuseToken };
  readonly reuseLayouts: Readonly<ReadonlySet<string>>;
  readonly signature: CSignature;
  readonly context?: TailContext;
}
export interface Writer {
  readonly line: (...lines: readonly string[]) => void;
  readonly append: (lines: readonly string[], indent?: string) => void;
  readonly take: (emitted: Emitted) => CValue;
  readonly done: (value: CValue) => Emitted;
  readonly lines: readonly string[];
}
export const writer = (): Writer => {
  const lines: string[] = [];
  return {
    lines,
    line: (...text): void => {lines.push(...text);},
    append: (text, indent = ""): void => {lines.push(...text.map((line) => `${indent}${line}`));},
    take: (emitted): CValue => {lines.push(...emitted.lines); return emitted.value;},
    done: (value) => ({ lines, value }),
  };
};
export const bind = (scope: Readonly<CScope>, name: string, value: CValue): Readonly<CScope> => ({ ...scope, environment: new Map([...scope.environment, [name, value]]) });
export const reuseTokens = (): CScope["reuse"] => {
  const tokens: ReuseToken[] = [];
  return { tokens, add: (token): ReuseToken => {tokens.push(token); return token;} };
};
export const shapeOf = (type: CType): CSignature => {
  if (type.signature === undefined) {throw new Error(`internal error: ${type.key} has no C signature`);}
  return type.signature;
};
export const resultZero = (scope: Readonly<CScope>): string => scope.result.native === undefined ? "return;" : `return (${scope.result.native}){0};`;
export const propagate = (scope: Readonly<CScope>): string => scope.abortLabel === undefined ? resultZero(scope) : `goto ${scope.abortLabel};`;

export interface CEmission { readonly scope: Readonly<CScope>; readonly out: Writer }

export const unreachable = (node: never): never => {throw new Error(`internal error: unhandled C term ${JSON.stringify(node)}`);};
