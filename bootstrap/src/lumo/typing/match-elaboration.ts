// Elaborates matches and pattern lets. An arm keeps its or-pattern's alternatives and its guard, except in a match whose
// Guard writes a place, which leaves as plain matches (typing/arms.ts).
import type { EnumDefinition, Type, TypeInference } from "#src/lumo/typing/types.ts";
import type { Expression, MatchArm } from "#src/lumo/typing/elaborated.ts";
import type { Expression as SourceExpression, Statement as SourceStatement } from "#src/lumo/syntax.ts";
import { alternativeRows, rowsMatch, writesPlace } from "#src/lumo/typing/arms.ts";
import { fail, modeOf } from "#src/lumo/typing/types.ts";
import type { Context } from "#src/lumo/typing/chosen-impls.ts";
import { Environment } from "#src/lumo/typing/environment.ts";
import { PatternElaborator } from "#src/lumo/typing/patterns.ts";
import { missingPattern } from "#src/lumo/typing/exhaustiveness.ts";

type Loc = SourceExpression["loc"];
type Block = Extract<SourceExpression, { readonly kind: "block" }>;
type SourceArm = Extract<SourceExpression, { readonly kind: "match" }>["arms"][number];
interface Elaborating {
  readonly expression: (source: SourceExpression, context: Context, expected?: Type) => Expression;
  readonly block: (source: Block, context: Context, expected: Type | undefined) => Expression;
}
interface Slot { readonly context: Context; readonly expected: Type | undefined }

// Core's Bool, which a guard is: the enum a written `Bool` names where the match is.
const boolDefinition = (context: Context, loc: Loc): EnumDefinition => {
  const type = context.environment.resolveType({ kind: "nameType", name: "Bool", arguments: [], loc }, context.environment);
  return type.kind === "enum" ? type.definition : fail(loc, "a guard needs core's Bool");
};

const MatchElaborator = class {
  private readonly inference: Readonly<InstanceType<typeof TypeInference>>;
  private readonly patterns: Readonly<InstanceType<typeof PatternElaborator>>;
  private readonly elaborating: Elaborating;
  public constructor(inference: Readonly<InstanceType<typeof TypeInference>>, elaborating: Elaborating) {
    this.inference = inference;
    this.patterns = new PatternElaborator(inference);
    this.elaborating = elaborating;
  }
  public match(source: Extract<SourceExpression, { readonly kind: "match" }>, slot: Slot): Expression {
    const { context, expected } = slot;
    const subject = this.elaborating.expression(source.subject, context);
    const arms: MatchArm[] = [];
    for (const arm of source.arms) { arms.push(this.arm(arm, subject.type, { context, expected: expected ?? this.armsType(arms) })); }
    this.exhaustive(arms, subject);
    const type = expected ?? this.armsType(arms);
    if (type === undefined) { return fail(source.loc, "result type of an empty match without a slot is not yet specified"); }
    return this.built(subject, arms, { loc: source.loc, type, context });
  }
  // The match the arms make, as plain matches when a guard writes a place (typing/arms.ts).
  private built(subject: Expression, arms: readonly MatchArm[], { loc, type, context }: { readonly loc: Loc; readonly type: Type; readonly context: Context }): Expression {
    const shape = { loc, type, mode: modeOf(this.inference.resolve(type)) };
    if (!arms.some((arm) => arm.guard !== undefined && writesPlace(arm.guard))) { return { ...shape, kind: "match", subject, arms }; }
    return rowsMatch(subject, arms.flatMap((arm) => alternativeRows(arm, arm.patterns)), { ...shape, bool: () => boolDefinition(context, loc) });
  }
  // `let p = v; rest` is a match of v with one arm, whose patterns are p's alternatives, running rest.
  public patternLet(source: Extract<SourceStatement, { readonly kind: "let" }>, rest: Block, slot: Slot): Expression {
    const { context, expected } = slot;
    const annotation = source.type === undefined ? undefined : context.environment.resolveType(source.type, context.environment);
    const subject = this.elaborating.expression(source.value, context, annotation);
    const environment = new Environment(context.environment);
    const patterns = this.patterns.irrefutable(source.pattern, annotation ?? subject.type, environment);
    const body = this.elaborating.block(rest, { ...context, environment }, expected);
    return { loc: source.loc, type: body.type, mode: modeOf(this.inference.resolve(body.type)), kind: "match", subject, arms: [{ loc: source.loc, patterns, guard: undefined, body, slotMode: "computation" }] };
  }
  // Without a slot, the first arm whose type is not ! gives the match its type, which a ! arm fits.
  private armsType(arms: readonly MatchArm[]): Type | undefined { return (arms.find((arm) => this.inference.resolve(arm.body.type).kind !== "never") ?? arms.at(0))?.body.type; }
  // An arm with a guard may not be taken, so only the arms without one must cover every value.
  private exhaustive(arms: readonly MatchArm[], subject: Expression): void {
    const witness = missingPattern(arms.flatMap((arm) => arm.guard === undefined ? arm.patterns : []), this.inference.resolve(subject.type));
    if (witness !== undefined) { fail(subject.loc, `non-exhaustive match; missing case: ${witness}${arms.some((arm) => arm.guard !== undefined) ? " (an arm with a guard covers nothing)" : ""}`); }
  }
  // The arm's patterns, one for each alternative of its pattern; its guard and body see the names the pattern binds.
  private arm(source: SourceArm, type: Type, slot: Slot): MatchArm {
    const scope = new Environment(slot.context.environment);
    const patterns = this.patterns.alternatives(source.pattern, type, scope);
    const inner = { ...slot.context, environment: scope };
    const guard = source.guard === undefined ? undefined : this.elaborating.expression(source.guard, inner, { kind: "enum", definition: boolDefinition(inner, source.guard.loc), arguments: [] });
    const body = this.elaborating.expression(source.body, inner, slot.expected);
    return { loc: source.loc, patterns, guard, body, slotMode: "computation" };
  }
};

// The elaborator reads places and fields through here too, beside matches.
export { MatchElaborator };
export { BranchElaborator } from "#src/lumo/typing/branches.ts";
export { ConditionElaborator } from "#src/lumo/typing/conditions.ts";
export { bindPlaces, fieldAccess, isStruct, modeArgument, mutPlace, place } from "#src/lumo/typing/exhaustiveness.ts";
