import type { Binding, Pattern } from "#src/lumo/typing/elaborated.ts";
import type { Type, TypeInference, VariantDefinition } from "#src/lumo/typing/types.ts";
import { fail, substitute, typeName } from "#src/lumo/typing/types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import type { Pattern as SourcePattern } from "#src/lumo/syntax.ts";

interface Constructor { readonly name: string; readonly variant: VariantDefinition; readonly fields: readonly Type[] }
const constructors = (type: Type): readonly Constructor[] | undefined => {
  if (type.kind !== "enum") { return undefined; }
  const substitutions = new Map(type.definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
  return type.definition.variants.map((variant) => ({ name: `${type.definition.name}.${variant.name}`, variant, fields: variant.fields.map((field) => substitute(field.type, substitutions)) }));
};
const wildcard = (type: Type): Pattern => ({ kind: "wildcard", type, loc: { line: 1, column: 1 } });
const render = (constructor: Constructor, fields: readonly string[]): string => {
  switch (constructor.variant.style) {
    case "unitFields": { return constructor.name; }
    case "positionalFields": { return `${constructor.name}(${fields.join(", ")})`; }
    case "namedFields": { return `${constructor.name} { ${fields.map((field, index) => `${constructor.variant.fields[index].name}: ${field}`).join(", ")} }`; }
    default: { const exhaustive: never = constructor.variant.style; return exhaustive; }
  }
};
const specialize = (matrix: readonly (readonly Pattern[])[], constructor: Constructor): readonly (readonly Pattern[])[] => matrix.flatMap(([head, ...tail]) => {
  if (head.kind === "variant") { return head.variant === constructor.variant ? [[...head.fields, ...tail]] : []; }
  return [[...constructor.fields.map(wildcard), ...tail]];
});
const coverage = {
  completeWitness(matrix: readonly (readonly Pattern[])[], available: readonly Constructor[], tailTypes: readonly Type[]): readonly string[] | undefined {
    for (const constructor of available) {
      const witness = this.missing(specialize(matrix, constructor), [...constructor.fields, ...tailTypes]);
      if (witness !== undefined) { return [render(constructor, witness.slice(0, constructor.fields.length)), ...witness.slice(constructor.fields.length)]; }
    }
    return undefined;
  },
  // Constructor specialization and the default matrix reduce the pattern matrix one column at a time.
  missing(matrix: readonly (readonly Pattern[])[], types: readonly Type[]): readonly string[] | undefined {
    const type = types.at(0);
    if (type === undefined) { return matrix.length === 0 ? [] : undefined; }
    if (type.kind === "tuple" || type.kind === "unit") {
      return this.tupleWitness(matrix, type.kind === "unit" ? [] : type.elements, types.slice(1));
    }
    const available = constructors(type);
    const present = new Set(matrix.flatMap(([head]) => head.kind === "variant" ? [head.variant] : []));
    if (available?.every((constructor) => present.has(constructor.variant)) === true) { return this.completeWitness(matrix, available, types.slice(1)); }
    return this.defaultWitness(matrix, types.slice(1), available?.find((constructor) => !present.has(constructor.variant)));
  },
  tupleWitness(matrix: readonly (readonly Pattern[])[], elements: readonly Type[], tail: readonly Type[]): readonly string[] | undefined {
    const expanded = matrix.map(([head, ...rest]) => [...(head.kind === "tuple" ? head.fields : elements.map((element) => wildcard(element))), ...rest]);
    const witness = this.missing(expanded, [...elements, ...tail]);
    return witness === undefined ? undefined : [`(${witness.slice(0, elements.length).join(", ")}${elements.length === 1 ? "," : ""})`, ...witness.slice(elements.length)];
  },
  defaultWitness(matrix: readonly (readonly Pattern[])[], types: readonly Type[], absent: Constructor | undefined): readonly string[] | undefined {
    const witness = this.missing(matrix.flatMap(([head, ...tail]) => head.kind === "variant" ? [] : [tail]), types);
    if (witness === undefined) { return undefined; }
    return [absent === undefined ? "_" : render(absent, absent.fields.map(() => "_")), ...witness];
  },
};
// A variant pattern names its enum as `Color.red`, or as `util.Color.red` for an enum of an imported module.
const importedVariantPathLength = 3;
const variantFor = (source: Extract<SourcePattern, { readonly kind: "variantPattern" }>, type: Type, environment: Scope): VariantDefinition => {
  const imported = source.path.length === importedVariantPathLength ? environment.imported(source.path[0] ?? "")?.enums.get(source.path[1] ?? "") : undefined;
  const [enumName, variantName, ...tail] = imported === undefined ? source.path : source.path.slice(1);
  if (type.kind !== "enum" || tail.length > 0 || enumName !== type.definition.name || (imported !== undefined && imported !== type.definition)) { return fail(source.loc, `unknown variant ${source.path.join(".")} for ${typeName(type)}`); }
  const variant = type.definition.variants.find((candidate) => candidate.name === variantName);
  if (variant === undefined) { return fail(source.loc, `unknown variant ${source.path.join(".")}`); }
  if (source.fields.kind !== variant.style) { fail(source.loc, `wrong pattern field form for ${source.path.join(".")}`); }
  return variant;
};
export const namedFields = <Field extends { readonly name: string; readonly loc: Loc }>(fields: readonly Field[], variant: VariantDefinition, options: { readonly loc: Loc; readonly rest?: boolean }): readonly Field[] => {
  const names = new Map<string, Field>();
  for (const field of fields) {
    if (!variant.fields.some((candidate) => candidate.name === field.name)) { fail(field.loc, `unknown field ${field.name}`); }
    if (names.has(field.name)) { fail(field.loc, `duplicate field ${field.name}`); }
    names.set(field.name, field);
  }
  if (options.rest !== true && names.size !== variant.fields.length) { fail(options.loc, `missing named fields: ${variant.fields.filter((field) => field.name !== undefined && !names.has(field.name)).map((field) => field.name).join(", ")}`); }
  return variant.fields.flatMap((field) => {
    const found = field.name === undefined ? undefined : names.get(field.name);
    return found === undefined ? [] : [found];
  });
};
export const patternSources = (source: Extract<SourcePattern, { readonly kind: "variantPattern" }>, variant: VariantDefinition): readonly (SourcePattern | undefined)[] => {
  const { fields } = source;
  if (fields.kind === "unitFields") { return []; }
  if (fields.kind === "positionalFields") { return fields.fields; }
  namedFields(fields.fields, variant, { loc: source.loc, rest: fields.rest !== undefined });
  return variant.fields.map((field) => fields.fields.find((candidate) => candidate.name === field.name)?.pattern);
};
export const missingPattern = (patterns: readonly Pattern[], type: Type): string | undefined => coverage.missing(patterns.map((pattern) => [pattern]), [type])?.[0];
export const PatternElaborator = class {
  private readonly inference: Readonly<InstanceType<typeof TypeInference>>;
  public constructor(inference: Readonly<InstanceType<typeof TypeInference>>) { this.inference = inference; }
  public pattern(source: SourcePattern, type: Type, environment: Scope): Pattern {
    const resolved = this.inference.resolve(type);
    if (source.kind === "wildcardPattern") { return { kind: "wildcard", loc: source.loc, type: resolved }; }
    if (source.kind === "variablePattern") {
      const binding: Binding = { kind: "pattern", loc: source.loc, name: source.name, type: resolved };
      environment.bindUnique(binding);
      return { kind: "binding", loc: source.loc, type: resolved, binding };
    }
    if (source.kind === "tuplePattern") { return this.tuple(source, resolved, environment); }
    return this.variant(source, resolved, environment);
  }
  private tuple(source: Extract<SourcePattern, { readonly kind: "tuplePattern" }>, type: Type, environment: Scope): Pattern {
    if (type.kind !== "tuple" && type.kind !== "unit") { return fail(source.loc, "tuple pattern requires a tuple"); }
    const types = type.kind === "tuple" ? type.elements : [];
    if (source.fields.length > types.length || (source.rest === undefined && source.fields.length !== types.length)) { return fail(source.loc, "wrong tuple pattern arity"); }
    return { kind: "tuple", type, loc: source.loc, fields: types.map((fieldType, index) => {
      const field = source.fields.at(index);
      return field === undefined ? { kind: "wildcard", type: fieldType, loc: source.loc } : this.pattern(field, fieldType, environment);
    }) };
  }
  public irrefutable(source: SourcePattern, type: Type, environment: Scope): Pattern {
    const validate = (pattern: SourcePattern): void => {
      if (pattern.kind === "variantPattern") { fail(pattern.loc, "variant pattern is not allowed in let; expected an irrefutable pattern"); }
      if (pattern.kind === "tuplePattern") { for (const field of pattern.fields) { validate(field); } }
    };
    validate(source);
    return this.pattern(source, type, environment);
  }
  private variant(source: Extract<SourcePattern, { readonly kind: "variantPattern" }>, type: Type, environment: Scope): Pattern {
    const variant = variantFor(source, type, environment);
    if (type.kind !== "enum") { return fail(source.loc, "variant pattern requires an enum"); }
    const replacements = new Map(type.definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
    const types = variant.fields.map((field) => substitute(field.type, replacements));
    const patterns = patternSources(source, variant);
    const rest = source.fields.kind !== "unitFields" && source.fields.rest !== undefined;
    if (patterns.length > types.length || (!rest && patterns.length !== types.length)) { fail(source.loc, `wrong pattern arity for ${source.path.join(".")}`); }
    return { kind: "variant", loc: source.loc, type, variant, fields: types.map((fieldType, index) => {
      const pattern = patterns[index];
      return pattern === undefined ? { kind: "wildcard", loc: source.loc, type: fieldType } : this.pattern(pattern, fieldType, environment);
    }) };
  }
};
