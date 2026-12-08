import type { EffectReference, Pattern } from "#src/syntax.ts";
import type { TypedBundleEntry, TypedComput, TypedFunctionDeclaration } from "#src/typing/typed.ts";
import { checkTargetLiteral, integerRanges, targetInteger, targetIntegerRange } from "#src/types/integers.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";
import { integerRuntime } from "#runtime/io.ts";

// How emitted JavaScript represents LTIR's runtime structures: pattern tests on values, and the catch that ends a with on its own abort.

// The token a with's handler was installed under, and the name its catch clause binds.
interface AbortCatch { readonly token: string; readonly caught: string }

const capabilityNames = (effects: readonly EffectReference[]): string[] => effects.flatMap((effect) => effect.name === undefined ? [] : [effect.name]);

// Bind unnamed requirements as values before a nested function replaces the capabilities parameter.
const functionSignature = (shape: Readonly<Pick<TypedFunctionDeclaration, "effects" | "parameters" | "evidenceKeys">>, outer: Readonly<ReadonlyMap<string, string>>, fresh: (prefix: string) => string): { readonly parameters: readonly string[]; readonly environment: ReadonlyMap<string, string>; readonly setup: string } => {
  const capabilities = fresh("capabilities");
  const named = capabilityNames(shape.effects).map((name): readonly [string, string] => [name, fresh("capability")]);
  const values = shape.parameters.map(({ name }): readonly [string, string] => [name, fresh("value")]);
  const unnamed = shape.effects.filter((effect) => effect.name === undefined);
  const evidence = shape.evidenceKeys.map((key, index) => {
    const effect = unnamed.at(index);
    if (effect === undefined) {throw new Error("internal error: requirement evidence has no effect");}
    return [key, describeCapability(effect), fresh("evidence")] as const;
  });
  return {
    parameters: [capabilities, ...named.map(([, emitted]) => emitted), ...values.map(([, emitted]) => emitted)],
    environment: new Map([...outer, ["$capabilities", capabilities], ...evidence.flatMap(([key, name, value]): readonly (readonly [string, string])[] => [[key, value], [name, value]]), ...named, ...values]),
    setup: evidence.map(([key, , value]) => `const ${value} = (${capabilities}())[${JSON.stringify(key)}];`).join(" "),
  };
};

// A handler clause takes its named requirements from its with, as evidence, so they are not parameters of its function.
const clauseFunction = (clause: TypedComput): TypedComput => clause.kind === "function" ? { ...clause, effects: clause.effects.filter((effect) => effect.name === undefined) } : clause;

const patternCondition = (pattern: Pattern, value: string): string => {
  if (pattern.kind === "capturePattern") {return "true";}
  if (pattern.kind === "tagPattern") {return `${value} === ${JSON.stringify(pattern.value)}`;}
  return `Array.isArray(${value}) && ${value}.length === ${pattern.items.length}${pattern.items.map((item, index) => ` && (${patternCondition(item, `${value}[${index}]`)})`).join("")}`;
};

const handlerCatch = (parts: AbortCatch): string => `catch (${parts.caught}) { if (${parts.caught} && ${parts.caught}.$ltir === ${parts.token}) return ${parts.caught}.value; throw ${parts.caught}; }`;

const performedEvidence = (node: Extract<TypedComput, { readonly kind: "perform" }>): string => {
  if (node.evidence === undefined) {throw new Error("internal error: a perform without a capability variable has no evidence");}
  return node.evidence;
};

// A clause takes the performer's bundle of operation evidence; it runs on one holding each of its own effects' evidence, drawn from that bundle by the cap declaration's key or from the with's required evidence by position.
interface ClauseNames {
  readonly required: string;
  readonly clause: string;
  readonly names: readonly [operation: string, performer: string, operands: string];
}

const clauseAdapter = (entry: TypedBundleEntry, { required, clause, names }: ClauseNames): string => {
  const [operation, performer, operands] = names;
  const sources = (entry.clauseEvidence ?? [])
    .filter((evidence) => evidence.operation !== undefined || (evidence.required ?? -1) >= 0)
    .map((evidence) => `${JSON.stringify(evidence.key)}: ${evidence.operation === undefined ? `${required}[${evidence.required}]` : `(${performer}())[${JSON.stringify(evidence.operation)}]`}`);
  return `((${operation}) => (${performer}, ...${operands}) => ${operation}(() => ({${sources.join(", ")}}), ...${operands}))(${clause})`;
};

export { capabilityNames, clauseAdapter, clauseFunction, functionSignature, handlerCatch, patternCondition, performedEvidence };
export type { AbortCatch };

export const integerLiteral = (node: Extract<TypedComput, { readonly kind: "return" }>["value"], pointerWidth: PointerWidth): string | undefined => {
  if (node.kind !== "assertValue" || node.type.kind !== "name" || !integerRanges.has(node.type.name) || node.value.kind !== "tag" || !/^-?\d+$/u.test(node.value.value)) { return undefined; }
  checkTargetLiteral(BigInt(node.value.value), node.type.name, pointerWidth);
  return targetInteger(node.type.name, pointerWidth).endsWith("64") ? `${node.value.value}n` : node.value.value;
};

export const integerEntry = (main: TypedFunctionDeclaration | undefined, emitted: string, { entry, pointerWidth }: { readonly entry: string; readonly pointerWidth: PointerWidth }): string => {
  const instances = main?.effects.flatMap((effect): readonly (readonly [string, string, string])[] => {
    const type = effect.args?.[0];
    const range = type?.kind === "name" ? targetIntegerRange(type.name, pointerWidth) : undefined;
    return effect.capability === "Add" && range !== undefined ? [[capabilityKey(new Map(), effect), String(range[0]), String(range[1])]] : [];
  }) ?? [];
  if (main === undefined || (instances.length === 0 && !main.effects.some((effect) => effect.capability === "Trap"))) { return ""; }
  const runtimeKeys = new Set(["Trap", ...instances.map(([key]) => key)]);
  const named = main.effects.filter((effect) => effect.name !== undefined).map((effect) => runtimeKeys.has(capabilityKey(new Map(), effect)) ? `runtime[${JSON.stringify(capabilityKey(new Map(), effect))}]` : "args.shift()");
  return `const ${entry} = (capabilities, ...args) => { const runtime = (${integerRuntime.toString()})(${JSON.stringify(instances)}); return ${emitted}(() => ({ ...capabilities(), ...runtime }), ${[...named, "...args"].join(", ")}); };`;
};
