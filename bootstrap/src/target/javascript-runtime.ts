import type { EffectReference, Pattern } from "#src/syntax.ts";
import type { TypedBundleEntry, TypedComput } from "#src/typing/typed.ts";

// How emitted JavaScript represents LTIR's runtime structures: pattern tests on values, and the catch that ends a with on its own abort.

// The token a with's handler was installed under, and the name its catch clause binds.
interface AbortCatch { readonly token: string; readonly caught: string }

const capabilityNames = (effects: readonly EffectReference[]): string[] => effects.flatMap((effect) => effect.kind === "capability" && effect.name !== undefined ? [effect.name] : []);

// A handler clause takes its named requirements from its with, as evidence, so they are not parameters of its function.
const clauseFunction = (clause: TypedComput): TypedComput => clause.kind === "function" ? { ...clause, effects: clause.effects.filter((effect) => effect.kind !== "capability" || effect.name === undefined) } : clause;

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

// A clause takes the performer's bundle of operation evidence; it runs on one holding each of its own effects' evidence, drawn from that bundle by the cap declaration's key or from the with's required evidence by position, plus, for a row, everything the performer handed.
interface ClauseNames {
  readonly required: string;
  readonly clause: string;
  readonly names: readonly [operation: string, performer: string, operands: string];
}

const clauseAdapter = (entry: TypedBundleEntry, { required, clause, names }: ClauseNames): string => {
  const [operation, performer, operands] = names;
  const forwarded = entry.value.kind === "function" && entry.value.effects.some((effect) => effect.kind === "row") ? `...${performer}(), ` : "";
  const sources = (entry.clauseEvidence ?? [])
    .filter((evidence) => evidence.operation !== undefined || (evidence.required ?? -1) >= 0)
    .map((evidence) => `${JSON.stringify(evidence.key)}: ${evidence.operation === undefined ? `${required}[${evidence.required}]` : `(${performer}())[${JSON.stringify(evidence.operation)}]`}`);
  return `((${operation}) => (${performer}, ...${operands}) => ${operation}(() => ({${forwarded}${sources.join(", ")}}), ...${operands}))(${clause})`;
};

export { capabilityNames, clauseAdapter, clauseFunction, handlerCatch, patternCondition, performedEvidence };
export type { AbortCatch };
