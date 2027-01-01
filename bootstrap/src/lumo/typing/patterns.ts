// Elaborates written patterns. An or-pattern stands for several patterns without alternatives, one per choice of its
// Alternatives (lumo.typ, match): `Option.some(A | B)` is `Option.some(A)`, then `Option.some(B)`.
import type { Binding, Pattern } from "#src/lumo/typing/elaborated.ts";
import type { EnumDefinition, Type, TypeInference, VariantDefinition } from "#src/lumo/typing/types.ts";
import { fail, integerType, substitute, typeName } from "#src/lumo/typing/types.ts";
import { missingPattern, unitStruct, variantFor, visiblePatterns } from "#src/lumo/typing/exhaustiveness.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import type { Pattern as SourcePattern } from "#src/lumo/syntax.ts";

type Bind = (binding: Binding) => void;
interface Binder { readonly environment: Scope; readonly bind: Bind }
interface Branch { readonly alternative: SourcePattern; readonly names: Readonly<ReadonlyMap<string, Binding>>; readonly patterns: readonly Pattern[] }

// Every combination that takes one pattern from each choice, in order.
const product = (choices: readonly (readonly Pattern[])[]): readonly (readonly Pattern[])[] => {
  let combinations: readonly (readonly Pattern[])[] = [[]];
  for (const choice of choices) {
    const longer: (readonly Pattern[])[] = [];
    for (const combination of combinations) { for (const pattern of choice) { longer.push([...combination, pattern]); } }
    combinations = longer;
  }
  return combinations;
};
// The pattern with each binding replaced by the one of the same name.
const sharing = (pattern: Pattern, shared: Readonly<ReadonlyMap<string, Binding>>): Pattern => {
  if (pattern.kind === "binding") { return { ...pattern, binding: shared.get(pattern.binding.name) ?? pattern.binding }; }
  return pattern.kind === "wildcard" || pattern.kind === "integer" ? pattern : { ...pattern, fields: pattern.fields.map((field) => sharing(field, shared)) };
};
// A name one alternative binds and another does not.
const unshared = (first: Branch, other: Branch): string | undefined => [...first.names.keys()].find((name) => !other.names.has(name)) ?? [...other.names.keys()].find((name) => !first.names.has(name));
// The first part of a let pattern that may fail: an integer, or a variant pattern of an enum with more than one variant.
const refutablePart = (part: Pattern): Pattern | undefined => {
  if (part.kind === "integer") { return part; }
  if (part.kind === "variant" && part.type.kind === "enum" && part.type.definition.variants.length > 1) { return part; }
  return part.kind === "tuple" || part.kind === "variant" ? part.fields.map((field) => refutablePart(field)).find((found) => found !== undefined) : undefined;
};

const PatternElaborator = class {
  private readonly inference: Readonly<InstanceType<typeof TypeInference>>;
  public constructor(inference: Readonly<InstanceType<typeof TypeInference>>) { this.inference = inference; }
  // The patterns a written pattern stands for. They bind the same names, which the scope binds once.
  public alternatives(source: SourcePattern, type: Type, environment: Scope): readonly Pattern[] {
    return this.expand(source, type, { environment, bind: (binding) => { environment.bindUnique(binding); } });
  }
  // A let takes a pattern that cannot fail: a variant pattern only for an enum with one variant, `let Point { x, .. } = p;`,
  // Or an or-pattern whose alternatives together cover every value, `let (Shape.a(x) | Shape.b(x)) = s;`.
  public irrefutable(source: SourcePattern, type: Type, environment: Scope): readonly Pattern[] {
    const patterns = this.alternatives(source, type, environment);
    if (patterns.length > 1) {
      const witness = missingPattern(patterns, this.inference.resolve(type));
      return witness === undefined ? patterns : fail(source.loc, `or-pattern in let does not cover every value; missing case: ${witness}`);
    }
    const failing = patterns.map((pattern) => refutablePart(pattern)).find((found) => found !== undefined);
    if (failing === undefined) { return patterns; }
    const refused = failing.kind === "integer" ? "integer pattern" : "variant pattern of an enum with more than one variant";
    return fail(failing.loc, `${refused} is not allowed in let; expected an irrefutable pattern`);
  }
  private expand(source: SourcePattern, type: Type, binder: Binder): readonly Pattern[] {
    const resolved = this.inference.resolve(type);
    switch (source.kind) {
      case "wildcardPattern": { return [{ kind: "wildcard", loc: source.loc, type: resolved }]; }
      case "integerPattern": { return [this.integer(source, resolved)]; }
      case "variablePattern": { return [unitStruct(source, resolved, binder.environment) ?? PatternElaborator.variable(source, resolved, binder.bind)]; }
      case "tuplePattern": { return this.tuple(source, resolved, binder); }
      case "variantPattern": { return this.variant(source, resolved, binder); }
      case "orPattern": { return this.or(source, resolved, binder); }
      default: { const exhaustive: never = source; return exhaustive; }
    }
  }
  // A suffix names the integer's type; without one it is an integer literal of the subject's type.
  private integer(source: Extract<SourcePattern, { readonly kind: "integerPattern" }>, type: Type): Pattern {
    const written = source.suffix === "" ? this.inference.literal(source.loc) : integerType(source.suffix);
    if (written === undefined) { return fail(source.loc, "numeric suffix is not yet supported in elaboration"); }
    if (!this.inference.literals.numeric(type) && type.kind !== "parameter") { return fail(source.loc, `integer pattern requires an integer, got ${typeName(type)}`); }
    this.inference.unify(type, written, source.loc);
    return { kind: "integer", loc: source.loc, type: this.inference.resolve(type), value: source.value };
  }
  private static variable(source: Extract<SourcePattern, { readonly kind: "variablePattern" }>, type: Type, bind: Bind): Pattern {
    const binding: Binding = { kind: "pattern", loc: source.loc, name: source.name, type, mutable: source.mutable === true };
    bind(binding);
    return { kind: "binding", loc: source.loc, type, binding };
  }
  // An alternative binds its names apart from the others, each once.
  private branch(alternative: SourcePattern, type: Type, environment: Scope): Branch {
    const names = new Map<string, Binding>();
    const patterns = this.expand(alternative, type, { environment, bind: (binding) => {
      if (names.has(binding.name)) { fail(binding.loc, `duplicate parameter or pattern binding ${binding.name}`); }
      names.set(binding.name, binding);
    } });
    return { alternative, names, patterns };
  }
  // Two alternatives bind the same names, each at one type and with one mark.
  private agree(first: Branch, other: Branch): void {
    const name = unshared(first, other);
    if (name !== undefined) { fail(other.alternative.loc, `every alternative of an or-pattern binds the same names; ${name} is not bound in each`); }
    for (const [named, binding] of other.names) {
      const shared = first.names.get(named) ?? binding;
      if (shared.mutable !== binding.mutable) { fail(binding.loc, `${named} is mut in one alternative of an or-pattern and not in another`); }
      this.inference.unify(shared.type, binding.type, binding.loc);
    }
  }
  // The scope binds the first alternative's names, which all share.
  private or(source: Extract<SourcePattern, { readonly kind: "orPattern" }>, type: Type, binder: Binder): readonly Pattern[] {
    const [first, ...others] = source.alternatives.map((alternative) => this.branch(alternative, type, binder.environment));
    for (const other of others) { this.agree(first, other); }
    for (const binding of first.names.values()) { binder.bind(binding); }
    return [first, ...others].flatMap((branch) => branch.patterns.map((pattern) => sharing(pattern, first.names)));
  }
  private tuple(source: Extract<SourcePattern, { readonly kind: "tuplePattern" }>, type: Type, binder: Binder): readonly Pattern[] {
    if (type.kind !== "tuple" && type.kind !== "unit") { return fail(source.loc, "tuple pattern requires a tuple"); }
    const types = type.kind === "tuple" ? type.elements : [];
    if (source.fields.length > types.length || (source.rest === undefined && source.fields.length !== types.length)) { return fail(source.loc, "wrong tuple pattern arity"); }
    const choices = types.map((fieldType, index) => this.field(source.fields.at(index), fieldType, { loc: source.loc, binder }));
    return product(choices).map((fields): Pattern => ({ kind: "tuple", type, loc: source.loc, fields }));
  }
  // A field's patterns, or `_` for a field a `..` leaves out.
  private field(source: SourcePattern | undefined, type: Type, { loc, binder }: { readonly loc: Pattern["loc"]; readonly binder: Binder }): readonly Pattern[] {
    return source === undefined ? [{ kind: "wildcard", type, loc }] : this.expand(source, type, binder);
  }
  // The patterns written for a variant's fields, one per field it names, which must be all of them without `..`.
  private static fieldPatterns(source: Extract<SourcePattern, { readonly kind: "variantPattern" }>, target: { readonly definition: EnumDefinition; readonly variant: VariantDefinition; readonly arity: number }, environment: Scope): readonly (SourcePattern | undefined)[] {
    const patterns = visiblePatterns(source, target, environment);
    const rest = source.fields.kind !== "unitFields" && source.fields.rest !== undefined;
    if (patterns.length > target.arity || (!rest && patterns.length !== target.arity)) { fail(source.loc, `wrong pattern arity for ${source.path.join(".")}`); }
    return patterns;
  }
  private variant(source: Extract<SourcePattern, { readonly kind: "variantPattern" }>, type: Type, binder: Binder): readonly Pattern[] {
    const variant = variantFor(source, type, binder.environment);
    if (type.kind !== "enum") { return fail(source.loc, "variant pattern requires an enum"); }
    const replacements = new Map(type.definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
    const types = variant.fields.map((field) => substitute(field.type, replacements));
    const patterns = PatternElaborator.fieldPatterns(source, { definition: type.definition, variant, arity: types.length }, binder.environment);
    const choices = types.map((fieldType, index) => this.field(patterns[index], fieldType, { loc: source.loc, binder }));
    return product(choices).map((fields): Pattern => ({ kind: "variant", loc: source.loc, type, variant, fields }));
  }
};

export { PatternElaborator };
