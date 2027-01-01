// Elaborates conditions, the Bool terms and `===` of contracts (lumo.typ, 계약), and the impls a call in one names.
import type { Binding, Clause, Condition, Contract, Expression } from "#src/lumo/typing/elaborated.ts";
import type { ImplDefinition, IntegerType, Type, TypeInference, TypeParameter } from "#src/lumo/typing/types.ts";
import type { ImplReference, Clause as SourceClause, Condition as SourceCondition, Expression as SourceExpression } from "#src/lumo/syntax.ts";
import { bug, fail, substitute, typeName, valueTypeArgument } from "#src/lumo/typing/types.ts";
import { resolveRequirements, settle } from "#src/lumo/typing/resolve.ts";
import type { Context } from "#src/lumo/typing/chosen-impls.ts";
import { Environment } from "#src/lumo/typing/environment.ts";
import type { Requirement } from "#src/lumo/typing/resolve.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { coreBool } from "#src/lumo/typing/branches.ts";
import { inputs } from "#src/lumo/typing/associated.ts";
import { namedImpl } from "#src/lumo/typing/chosen-impls.ts";
import { uniqueName } from "#src/lumo/typing/signature-syntax.ts";

type Inference = Readonly<InstanceType<typeof TypeInference>>;
type Capability = Extract<Type, { readonly kind: "capability" }>;
interface Elaborating {
  readonly expression: (source: SourceExpression, context: Context, expected?: Type) => Expression;
  readonly requirements: () => Requirement[];
}
// What a fn's ensures are over: its parameters, already bound in the context's environment, and its result's type.
interface Contracted { readonly parameters: readonly Binding[]; readonly result: Type; readonly context: Context }
// An impl a call names, and the instance it implements.
interface Written { readonly instance: Capability; readonly named?: ImplDefinition; readonly preset?: Readonly<ReadonlyMap<TypeParameter, Type>> }
// What a call's {…} has named so far, for each instance its requirement needs.
interface Chosen { readonly required: readonly Type[]; readonly picks: Readonly<Map<number, Written>> }

const ConditionElaborator = class {
  private readonly inference: Inference;
  private readonly elaborating: Elaborating;
  // The requirements met so far, and the ensures of withs' fns not yet read.
  private met = 0;
  private readonly deferred: (() => void)[] = [];
  public constructor(inference: Inference, elaborating: Elaborating) {
    this.inference = inference;
    this.elaborating = elaborating;
  }
  // Meets the requirements gathered since the last time, which settles every type they and their literals have.
  private resolve(defaultInteger: IntegerType): void {
    const pending = this.elaborating.requirements().slice(this.met);
    this.met += pending.length;
    for (const [index, found] of resolveRequirements(pending, this.inference, defaultInteger).entries()) { pending[index].instances.push(...found); }
  }
  // Every body's types are settled before a fn's ensures are read, and every ensures a with writes comes after them.
  public afterBodies<Read>(defaultInteger: IntegerType, ensures: () => Read): Read {
    this.resolve(defaultInteger);
    const read = ensures();
    this.resolveDeferred(defaultInteger);
    return read;
  }
  // Reads an ensures once the code around it is settled, in the scope as it is here.
  public defer(clauses: readonly SourceClause[], contracted: Contracted, keep: (contract: Contract) => void): void {
    const context = { ...contracted.context, environment: contracted.context.environment.snapshot() };
    this.deferred.push(() => { keep(this.contract(clauses, { ...contracted, context })); });
  }
  // One such ensures may hold a with whose fns have their own, read in the round after.
  private resolveDeferred(defaultInteger: IntegerType): void {
    this.resolve(defaultInteger);
    const tasks = this.deferred.splice(0);
    if (tasks.length === 0) { return; }
    for (const task of tasks) { task(); }
    this.resolveDeferred(defaultInteger);
  }
  public contract(clauses: readonly SourceClause[], { parameters, result: type, context }: Contracted): Contract {
    const names = new Set<string>();
    const [{ loc }] = clauses;
    const result: Binding = { kind: "result", name: "return", type, loc, mutable: false };
    const environment = new Environment(context.environment);
    environment.bindLocal(result);
    return { parameters, result, clauses: clauses.map((clause): Clause => this.clause(clause, names, { ...context, environment, condition: true })) };
  }
  private clause({ name, condition, loc }: SourceClause, names: Readonly<Set<string>>, context: Context): Clause {
    if (name !== undefined) { uniqueName(names, { name, loc }, "clause name"); }
    return { name, condition: this.condition(condition, { ...context, environment: new Environment(context.environment) }), loc };
  }
  public condition(source: SourceCondition, context: Context): Condition {
    const { loc } = source;
    switch (source.kind) {
      case "holds": { return { kind: "holds", term: this.elaborating.expression(source.term, context, { kind: "enum", definition: coreBool(context, loc), arguments: [] }), loc }; }
      case "same": {
        const left = this.elaborating.expression(source.left, context);
        return { kind: "same", left, right: this.elaborating.expression(source.right, context, left.type), loc };
      }
      case "both": case "either": { return { kind: source.kind, left: this.condition(source.left, context), right: this.condition(source.right, context), loc }; }
      case "negated": { return { kind: "negated", operand: this.condition(source.operand, context), loc }; }
      case "implies": { return { kind: "implies", premise: this.condition(source.premise, context), conclusion: this.condition(source.conclusion, context), loc }; }
      default: { const exhaustive: never = source; return exhaustive; }
    }
  }
  // The impls a call's `{…}` names meet the requirements of its instances they implement, in place of what would.
  public choose(written: readonly ImplReference[] | undefined, elaborated: Expression, context: Context): Expression {
    if (written !== undefined) { this.take(written, elaborated, context); }
    return elaborated;
  }
  private take(written: readonly ImplReference[], elaborated: Expression, context: Context): void {
    const [{ loc }] = written;
    if (context.condition !== true) { fail(loc, "a call names its impls in {…} only in a condition"); }
    const requirements = this.elaborating.requirements();
    const index = this.requirementIndex(elaborated, loc);
    const chosen: Chosen = { required: requirements[index].required, picks: new Map() };
    for (const reference of written) { this.pick(reference, chosen, context.environment); }
    this.record(index, chosen);
    settle([requirements[index]], this.inference);
  }
  private record(index: number, { required, picks }: Chosen): void {
    const requirements = this.elaborating.requirements();
    requirements[index] = { ...requirements[index], named: required.map((_effect, at) => picks.get(at)?.named), preset: required.map((_effect, at) => picks.get(at)?.preset), explicit: required.map((_effect, at) => picks.has(at)) };
  }
  // The requirement of the call elaborated. A UFCS call whose receiver is not a place is the result of the block that
  // Holds the receiver.
  private requirementIndex(elaborated: Expression, loc: Expression["loc"]): number {
    const call = elaborated.kind === "block" ? elaborated.result : elaborated;
    if (call?.kind !== "call") { return fail(loc, "only a call takes {…}"); }
    let index = 0;
    for (const requirement of this.elaborating.requirements()) {
      if (requirement.instances === call.instances) { break; }
      index += 1;
    }
    return index;
  }
  private pick(reference: ImplReference, chosen: Chosen, environment: Scope): void {
    const choice = reference.kind === "boundImpl" ? this.bound(reference, environment) : this.named(reference, environment);
    chosen.picks.set(this.requirementOf(choice.instance, chosen, reference.loc), choice);
  }
  // `T as PartialOrd`: the instance whose Self is T.
  private bound(reference: Extract<ImplReference, { readonly kind: "boundImpl" }>, environment: Scope): Written {
    const self = valueTypeArgument(environment.resolveType(reference.self, environment), reference.self.loc);
    const instance = environment.resolveEffect(reference.capability, environment, { self, fill: (parameter) => this.inference.instantiate([parameter], reference.loc).get(parameter) ?? parameter, implemented: true });
    return instance.kind === "capability" ? { instance } : fail(reference.capability.loc, "the name after `as` must be a cap");
  }
  // `descending[T]()`: a named impl at the type arguments written; the others are inferred.
  private named(reference: Extract<ImplReference, { readonly kind: "namedImpl" }>, environment: Scope): Written {
    const impl = namedImpl(reference, environment);
    if (impl.abort !== undefined) { return fail(reference.loc, `impl ${reference.path.join(".")} may abort, so only a with chooses it`); }
    const preset = this.inference.instantiate(impl.typeParameters, reference.loc);
    this.apply(reference, { impl, preset }, environment);
    const instance = substitute(impl.instance, preset);
    return instance.kind === "capability" ? { instance, named: impl, preset } : bug(reference.loc, "an impl implements a type");
  }
  // The type arguments written fix the impl's first type parameters.
  private apply(reference: Extract<ImplReference, { readonly kind: "namedImpl" }>, { impl, preset }: { readonly impl: ImplDefinition; readonly preset: Readonly<ReadonlyMap<TypeParameter, Type>> }, environment: Scope): void {
    if (reference.arguments.length > impl.typeParameters.length) { fail(reference.loc, `impl ${reference.path.join(".")} takes ${impl.typeParameters.length} type argument(s), got ${reference.arguments.length}`); }
    for (const [index, argument] of reference.arguments.entries()) {
      this.inference.unify(preset.get(impl.typeParameters[index]) ?? impl.typeParameters[index], valueTypeArgument(environment.resolveType(argument, environment), argument.loc), argument.loc);
    }
  }
  // The requirement of the call an instance meets, whose cap arguments become the instance's. Of several it could meet
  // That are one instance, it is the first one declared that nothing is named for.
  private requirementOf(instance: Capability, chosen: Chosen, loc: Expression["loc"]): number {
    const wanted = inputs(instance);
    const found = chosen.required.flatMap((candidate, index) => {
      const needed = this.inference.resolve(candidate);
      const open = needed.kind === "capability" && needed.definition === instance.definition && !chosen.picks.has(index);
      return open && inputs(needed).every((argument, position) => this.overlaps(argument, wanted[position])) ? [{ index, needed }] : [];
    });
    const written = typeName(this.inference.resolve(instance));
    const first = found.at(0) ?? fail(loc, `this call requires no {${written}}`);
    if (found.map((each: Readonly<{ needed: Type }>) => each.needed).some((needed: Readonly<Type>) => !this.same(needed, first.needed))) { fail(loc, `{${written}} could meet more than one requirement of this call`); }
    const { index, needed } = first;
    for (const [position, argument] of inputs(needed).entries()) { this.inference.unify(argument, wanted[position], loc); }
    return index;
  }
  private same(left: Type, right: Type): boolean {
    return left.kind === "capability" && right.kind === "capability" && inputs(left).every((argument, position) => this.inference.equal(argument, inputs(right)[position]));
  }
  // Whether two types can still become one: a part inference has not fixed may become anything.
  private overlaps(left: Type, right: Type): boolean {
    const [first, second] = [this.inference.resolve(left), this.inference.resolve(right)];
    if ([first, second].some((type) => type.kind === "parameter" && !this.inference.settled(type))) { return true; }
    if (first.kind === "enum" && second.kind === "enum") { return first.definition === second.definition && first.arguments.every((argument, index) => this.overlaps(argument, second.arguments[index])); }
    if (first.kind === "tuple" && second.kind === "tuple") { return first.elements.length === second.elements.length && first.elements.every((element, index) => this.overlaps(element, second.elements[index])); }
    return this.inference.equal(first, second);
  }
};

export { ConditionElaborator };
