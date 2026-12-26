// `if`, `&&`, `||` and `!` are sugar for matches of core's Bool (lumo.typ, if), made here, so no later pass knows them.
// Core's Bool is taken from the prelude, which a module's own Bool does not replace.
import type { EnumDefinition, Type, TypeInference } from "#src/lumo/typing/types.ts";
import type { Expression, MatchArm } from "#src/lumo/typing/elaborated.ts";
import { fail, modeOf } from "#src/lumo/typing/types.ts";
import type { Context } from "#src/lumo/typing/chosen-impls.ts";
import { Environment } from "#src/lumo/typing/environment.ts";
import type { Expression as SourceExpression } from "#src/lumo/syntax.ts";
import { boolPattern } from "#src/lumo/typing/arms.ts";

type Loc = SourceExpression["loc"];
type Branching = Extract<SourceExpression, { readonly kind: "if" | "logical" | "not" }>;
interface Elaborating { readonly expression: (source: SourceExpression, context: Context, expected?: Type) => Expression }
interface Slot { readonly context: Context; readonly expected: Type | undefined }
// What a branch gives: a source expression, or a value the sugar leaves unwritten.
type Side = (context: Context) => Expression;
interface Sides { readonly subject: Expression; readonly whenTrue: Side; readonly whenFalse: Side }

const coreBool = (context: Context, loc: Loc): EnumDefinition => {
  const { environment } = context;
  return environment.options.prelude?.enums.get("Bool") ?? environment.enums.get("Bool") ?? fail(loc, "internal error: core has no Bool");
};

const boolType = (context: Context, loc: Loc): Type => ({ kind: "enum", definition: coreBool(context, loc), arguments: [] });

// Whether every value of an expression is a variant written there. Such a value's type is its variant alone, which a
// Pattern of another variant cannot match.
const written = (value: Expression): boolean => value.kind === "variant"
  || (value.kind === "block" && value.result !== undefined && written(value.result))
  || (value.kind === "match" && value.arms.every((arm) => written(arm.body)));

const BranchElaborator = class {
  private readonly inference: Readonly<InstanceType<typeof TypeInference>>;
  private readonly elaborating: Elaborating;
  public constructor(inference: Readonly<InstanceType<typeof TypeInference>>, elaborating: Elaborating) {
    this.inference = inference;
    this.elaborating = elaborating;
  }
  public branch(source: Branching, slot: Slot): Expression {
    switch (source.kind) {
      case "if": { return this.conditional(source, slot); }
      case "logical": { return this.logical(source, slot.context); }
      case "not": { return this.negation(source, slot.context); }
      default: { const exhaustive: never = source; return exhaustive; }
    }
  }
  // Without an else the false side is `()`, so the block is too.
  private conditional(source: Extract<SourceExpression, { readonly kind: "if" }>, { context, expected }: Slot): Expression {
    const subject = this.condition(source.condition, context);
    const { alternative, loc } = source;
    const wanted: Type | undefined = alternative === undefined ? { kind: "unit" } : expected;
    const first = this.side(source.consequent, wanted)(context);
    const given = wanted ?? (this.inference.resolve(first.type).kind === "never" ? undefined : first.type);
    const second = alternative === undefined ? this.unit(loc) : this.side(alternative, given)(context);
    const type = given ?? second.type;
    return this.match(context, { subject, whenTrue: () => first, whenFalse: () => second }, { loc, type });
  }
  // The right operand is an arm, so it runs only when the left one does not decide the result.
  private logical(source: Extract<SourceExpression, { readonly kind: "logical" }>, context: Context): Expression {
    const { loc } = source;
    const subject = this.condition(source.left, context);
    const right: Side = (inner) => this.condition(source.right, inner);
    const decided = (inner: Context): Expression => this.boolean(inner, source.operator === "||", loc);
    const [whenTrue, whenFalse] = source.operator === "&&" ? [right, decided] : [decided, right];
    return this.match(context, { subject, whenTrue, whenFalse }, { loc, type: boolType(context, loc) });
  }
  private negation(source: Extract<SourceExpression, { readonly kind: "not" }>, context: Context): Expression {
    const { loc } = source;
    const subject = this.condition(source.operand, context);
    return this.match(context, { subject, whenTrue: (inner) => this.boolean(inner, false, loc), whenFalse: (inner) => this.boolean(inner, true, loc) }, { loc, type: boolType(context, loc) });
  }
  private match(context: Context, { subject, whenTrue, whenFalse }: Sides, { loc, type }: { readonly loc: Loc; readonly type: Type }): Expression {
    const definition = coreBool(context, loc);
    const arm = (name: "true" | "false", side: Side): MatchArm => ({ loc, patterns: [boolPattern(definition, name, loc)], guard: undefined, body: side({ ...context, environment: new Environment(context.environment) }), slotMode: "computation" });
    const arms = [arm("true", whenTrue), arm("false", whenFalse)];
    // A `!` condition never gives a value to choose by, so the whole form is that condition, which fits any slot. A
    // Match has no pattern for `!`, and the branches, checked above, never run.
    const chosen = (value: Expression): Expression => ({ ...this.node(loc, type), kind: "match", subject: value, arms });
    if (this.inference.resolve(subject.type).kind === "never") { return subject; }
    return written(subject) ? this.held(context, subject, chosen) : chosen(subject);
  }
  // Holds the subject in a Bool, so both patterns match it.
  private held(context: Context, value: Expression, use: (held: Expression) => Expression): Expression {
    const { loc } = value;
    const binding = { kind: "local", name: "condition#", loc, type: boolType(context, loc) } as const;
    const result = use({ ...this.node(loc, binding.type), kind: "reference", binding });
    return { ...this.node(loc, result.type), kind: "block", statements: [{ kind: "let", loc, binding, value, slotMode: "computation" }], result };
  }
  private side(source: SourceExpression, expected: Type | undefined): Side { return (context) => this.elaborating.expression(source, context, expected); }
  private condition(source: SourceExpression, context: Context): Expression { return this.elaborating.expression(source, context, boolType(context, source.loc)); }
  private boolean(context: Context, value: boolean, loc: Loc): Expression {
    const name = value ? "true" : "false";
    const variant = coreBool(context, loc).variants.find((candidate) => candidate.name === name) ?? fail(loc, `internal error: Bool has no variant ${name}`);
    return { ...this.node(loc, boolType(context, loc)), kind: "variant", variant, fields: [], fieldEvaluationOrder: [] };
  }
  private unit(loc: Loc): Expression { return { ...this.node(loc, { kind: "unit" }), kind: "unit" }; }
  private node(loc: Loc, type: Type): Pick<Expression, "loc" | "type" | "mode"> { return { loc, type, mode: modeOf(this.inference.resolve(type)) }; }
};

export { BranchElaborator, coreBool };
