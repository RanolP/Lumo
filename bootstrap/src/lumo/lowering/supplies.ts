import type { Binding, Expression } from "#src/lumo/typing/elaborated.ts";
import type { EffectReference, Loc, Type as SyntaxType } from "#src/syntax.ts";
import type { ImplDefinition, Resolution } from "#src/lumo/typing/types.ts";
import { declaredEffects, lowerCapability } from "#src/lumo/lowering/resolutions.ts";
import { substitute, substituteEffects } from "#src/types/substitute.ts";
import type { SupplyFacts } from "#src/lumo/lowering/integers.ts";
import { children } from "#src/lumo/typing/elaborated.ts";
import { fail } from "#src/diagnostic.ts";
import { lowerType } from "#src/lumo/lowering/signatures.ts";
import { methodEffects } from "#src/lumo/lowering/capabilities.ts";
import { writtenId } from "#src/effects/variables.ts";

type Call = Extract<Expression, { readonly kind: "call" }>;
type Block = Extract<Expression, { readonly kind: "block" }>;
type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
type Substitutions = Readonly<ReadonlyMap<string, SyntaxType>>;
// A clause of a handler a call or a with builds for an impl: the impl's fn it calls, at the impl's type arguments, and
// The keys of the caps it is handed rather than takes from the enclosing function: its operation's own, and the impls
// Built for it first.
interface Clause { readonly binding: Binding; readonly substitutions: Substitutions; readonly given: Readonly<ReadonlySet<number>> }
// What the impls a call or a with builds meet, by number (captureId), and the clauses that take the rest of what their fns require.
interface Demand { readonly met: Readonly<ReadonlySet<number>>; readonly clauses: readonly Clause[] }

const clause = (method: Readonly<ImplDefinition["methods"][number]>, at: { readonly resolution: Readonly<Resolution>; readonly substitutions: Substitutions; readonly nested: readonly number[] }, loc: Loc): Clause => {
  if (method.binding.type.kind !== "function") { return fail(loc, "internal error: an impl method is not a function"); }
  return { binding: method.binding, substitutions: at.substitutions, given: new Set([...declaredEffects(at.resolution.instance, method.operation, loc), ...at.nested]) };
};
// The clauses of the handler for a resolution's impl, after those of the impls it requires, in the order the with builds
// Them. An impl written in a with has its clauses where the with is, and an impl that may abort is handed raise.
const resolutionClauses = (resolution: Readonly<Resolution>, loc: Loc): readonly Clause[] => {
  const { impl } = resolution;
  const typeArguments = resolution.typeArguments.map((type) => lowerType(type, loc));
  const substitutions = new Map(impl.typeParameters.map((parameter, index) => [parameter.name, typeArguments[index]]));
  const requirements = resolution.requirements.flatMap((requirement) => requirement === undefined ? [] : [requirement]);
  const inner = requirements.flatMap((requirement) => requirement.chosen === true ? [] : resolutionClauses(requirement, loc));
  if (impl.inline !== undefined) { return inner; }
  const abort = impl.abort === undefined ? [] : [writtenId({ loc, capability: "AbortWith", args: [substitute(lowerType(impl.abort, loc), substitutions)] })];
  const nested = [...requirements.map((requirement) => writtenId(lowerCapability(requirement.instance, loc))), ...abort];
  return [...inner, ...impl.methods.map((method) => clause(method, { resolution, substitutions, nested }, loc))];
};
const demandOf = (built: Readonly<Call | Block>): Demand => {
  const resolutions = built.kind === "call" ? built.instances : built.chosen ?? [];
  return { met: new Set(resolutions.map((resolution) => writtenId(lowerCapability(resolution.instance, built.loc)))), clauses: resolutions.flatMap((resolution) => resolution.chosen === true ? [] : resolutionClauses(resolution, built.loc)) };
};
const takenBy = (taker: Clause, effects: Requirements): readonly EffectReference[] => substituteEffects(methodEffects(effects, taker.binding), taker.substitutions).filter((effect) => !taker.given.has(writtenId(effect)));

// What the impls each call and with of a module's bodies build meet and take from the enclosing function. Their shape is
// Worked out once, from the resolutions, before the module's summaries; a round of the fixpoint only reads what their fns
// Require. An expression the lowering builds itself is worked out when it asks.
const Supplies = class implements SupplyFacts {
  private readonly demands = new Map<Expression, Demand>();
  public constructor(bodies: readonly Expression[]) { for (const body of bodies) { this.collect(body); } }
  public taken(built: Readonly<Call | Block>, effects: Requirements): readonly EffectReference[] { return this.demand(built).clauses.flatMap((taker) => takenBy(taker, effects)); }
  public unmet(built: Readonly<Call | Block>, required: readonly EffectReference[]): readonly EffectReference[] {
    const { met } = this.demand(built);
    return met.size === 0 ? required : required.filter((effect) => !met.has(writtenId(effect)));
  }
  private demand(built: Readonly<Call | Block>): Demand { return this.demands.get(built) ?? demandOf(built); }
  private collect(expression: Expression): void {
    if (expression.kind === "call" && expression.instances.length > 0 || expression.kind === "block" && (expression.chosen?.length ?? 0) > 0) { this.demands.set(expression, demandOf(expression)); }
    const inline = expression.kind === "block" ? (expression.chosen ?? []).flatMap((resolution) => resolution.impl.inline ?? []).map((method) => method.body) : [];
    for (const child of [...inline, ...children(expression)]) { this.collect(child); }
  }
};

export { Supplies };
