// Elaborates matches and pattern lets. Their or-patterns and guards leave as plain matches (typing/arms.ts).
import type { EnumDefinition, Type, TypeInference } from "#src/lumo/typing/types.ts";
import type { Expression as SourceExpression, Statement as SourceStatement } from "#src/lumo/syntax.ts";
import { alternativeRows, rowsMatch } from "#src/lumo/typing/arms.ts";
import { fail, modeOf } from "#src/lumo/typing/types.ts";
import type { Context } from "#src/lumo/typing/chosen-impls.ts";
import { Environment } from "#src/lumo/typing/environment.ts";
import type { Expression } from "#src/lumo/typing/elaborated.ts";
import { PatternElaborator } from "#src/lumo/typing/patterns.ts";
import type { Row } from "#src/lumo/typing/arms.ts";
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
    const rows: Row[] = [];
    for (const arm of source.arms) { rows.push(...this.arm(arm, subject.type, { context, expected: expected ?? this.armsType(rows) })); }
    this.exhaustive(rows, subject);
    const type = expected ?? this.armsType(rows);
    if (type === undefined) { return fail(source.loc, "result type of an empty match without a slot is not yet specified"); }
    return rowsMatch(subject, rows, { loc: source.loc, type, mode: modeOf(this.inference.resolve(type)), bool: () => boolDefinition(context, source.loc) });
  }
  // `let p = v; rest` is a match of v whose arms are p's alternatives, each running rest.
  public patternLet(source: Extract<SourceStatement, { readonly kind: "let" }>, rest: Block, slot: Slot): Expression {
    const { context, expected } = slot;
    const annotation = source.type === undefined ? undefined : context.environment.resolveType(source.type, context.environment);
    const subject = this.elaborating.expression(source.value, context, annotation);
    const environment = new Environment(context.environment);
    const patterns = this.patterns.irrefutable(source.pattern, annotation ?? subject.type, environment);
    const body = this.elaborating.block(rest, { ...context, environment }, expected);
    return rowsMatch(subject, alternativeRows({ loc: source.loc, guard: undefined, body }, patterns), { loc: source.loc, type: body.type, mode: modeOf(this.inference.resolve(body.type)), bool: () => boolDefinition(context, source.loc) });
  }
  // Without a slot, the first arm whose type is not ! gives the match its type, which a ! arm fits.
  private armsType(rows: readonly Row[]): Type | undefined { return (rows.find((row) => this.inference.resolve(row.body.type).kind !== "never") ?? rows.at(0))?.body.type; }
  // An arm with a guard may not be taken, so only the arms without one must cover every value.
  private exhaustive(rows: readonly Row[], subject: Expression): void {
    const witness = missingPattern(rows.flatMap((row) => row.guard === undefined ? [row.pattern] : []), this.inference.resolve(subject.type));
    if (witness !== undefined) { fail(subject.loc, `non-exhaustive match; missing case: ${witness}${rows.some((row) => row.guard !== undefined) ? " (an arm with a guard covers nothing)" : ""}`); }
  }
  // One row for each alternative of the arm's pattern; its guard and body see the names the pattern binds.
  private arm(source: SourceArm, type: Type, slot: Slot): readonly Row[] {
    const scope = new Environment(slot.context.environment);
    const patterns = this.patterns.alternatives(source.pattern, type, scope);
    const inner = { ...slot.context, environment: scope };
    const guard = source.guard === undefined ? undefined : this.elaborating.expression(source.guard, inner, { kind: "enum", definition: boolDefinition(inner, source.guard.loc), arguments: [] });
    const body = this.elaborating.expression(source.body, inner, slot.expected);
    return alternativeRows({ loc: source.loc, guard, body }, patterns);
  }
};

// The elaborator reads places and fields through here too, beside matches.
export { MatchElaborator };
export { bindPlaces, fieldAccess, isStruct, modeArgument, place } from "#src/lumo/typing/exhaustiveness.ts";
