import type { Argument, Binding, Expression, Pattern, Place } from "#src/lumo/typing/elaborated.ts";
import type { EnumDefinition, Type, TypeInference, VariantDefinition } from "#src/lumo/typing/types.ts";
import type { Expression as SourceExpression, Pattern as SourcePattern } from "#src/lumo/syntax.ts";
import { fail, modeOf, substitute, typeName } from "#src/lumo/typing/types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";

interface Parts {
  readonly types: readonly Type[];
  readonly index: number;
  readonly pattern: (fields: readonly Pattern[]) => Pattern;
}

// A struct is an enum whose one variant has the enum's name, so `Point` written alone stands for `Point.Point`.
const isStruct = (definition: EnumDefinition | undefined): definition is EnumDefinition => definition?.variants.length === 1 && definition.variants[0]?.name === definition.name;

const missing = (type: Type, member: string | number): string => typeof member === "number" ? `${typeName(type)} has no position ${member}` : `${typeName(type)} has no field ${member}`;

// A priv field is seen only in the module that declares its enum; a submodule such as core.io is another module. Fails
// With the message for the first priv field among the indices when the scope's module is another one.
const requireVisible = ({ definition, variant, indices }: { readonly definition: EnumDefinition; readonly variant: VariantDefinition; readonly indices: readonly number[] }, environment: Scope, failure: (field: string, module: string) => { readonly loc: Loc; readonly message: string }): void => {
  const index = definition.module === environment.options.naming?.module ? undefined : indices.find((candidate) => variant.fields[candidate].priv);
  if (index === undefined) { return; }
  const { name } = variant.fields[index];
  const { loc, message } = failure(name === undefined ? `position ${index}` : `field ${name}`, definition.module ?? "");
  fail(loc, message);
};

// A one-variant enum's field by name, or by position when its fields have no names.
const variantParts = (type: Extract<Type, { readonly kind: "enum" }>, member: string | number, { loc, environment }: { readonly loc: Loc; readonly environment: Scope }): Parts => {
  if (type.definition.variants.length !== 1) { return fail(loc, `${typeof member === "number" ? "positional access" : `field ${member}`} requires a tuple or a one-variant enum, got ${typeName(type)}; use match`); }
  const [variant] = type.definition.variants;
  const positional = variant.style === "positionalFields" && typeof member === "number" && member < variant.fields.length ? member : -1;
  const index = typeof member === "number" ? positional : variant.fields.findIndex((field) => field.name === member);
  if (index === -1) { return fail(loc, missing(type, member)); }
  requireVisible({ definition: type.definition, variant, indices: [index] }, environment, (field, module) => ({ loc, message: `${field} of ${typeName(type)} is priv to module ${module}; it is not read or assigned outside it` }));
  const replacements = new Map(type.definition.typeParameters.map((parameter, position) => [parameter, type.arguments[position]]));
  return { types: variant.fields.map((field) => substitute(field.type, replacements)), index, pattern: (fields) => ({ kind: "variant", loc, type, variant, fields }) };
};

const parts = (type: Type, member: string | number, { loc, environment }: { readonly loc: Loc; readonly environment: Scope }): Parts => {
  if (type.kind === "enum") { return variantParts(type, member, { loc, environment }); }
  if (type.kind !== "tuple" || typeof member !== "number") { return fail(loc, `${typeof member === "number" ? "positional access" : `field ${member}`} requires a tuple or a one-variant enum, got ${typeName(type)}`); }
  if (member >= type.elements.length) { return fail(loc, `tuple position ${member} out of range for arity ${type.elements.length}`); }
  return { types: type.elements, index: member, pattern: (fields) => ({ kind: "tuple", loc, type, fields }) };
};

// `t.0`, `p.x` and `d.0` take one element of a tuple or one field of a one-variant enum: a match with one arm that binds it.
const fieldAccess = (subject: Expression, member: string | number, { loc, inference, environment }: { readonly loc: Loc; readonly inference: Readonly<InstanceType<typeof TypeInference>>; readonly environment: Scope }): Expression => {
  const { types, index, pattern } = parts(inference.resolve(subject.type), member, { loc, environment });
  const element = types[index];
  const binding: Binding = { kind: "pattern", name: "element", type: element, loc, mutable: false, generated: true };
  const fields = types.map((field, position): Pattern => position === index ? { kind: "binding", type: field, binding, loc } : { kind: "wildcard", type: field, loc });
  const node = { loc, type: element, mode: modeOf(element) };
  return { ...node, kind: "match", subject, arms: [{ loc, patterns: [pattern(fields)], guard: undefined, body: { ...node, kind: "reference", binding }, slotMode: "computation" }] };
};

// The field a read by fieldAccess takes: the one its pattern binds.
const fieldIndex = (read: Expression): number => {
  const pattern = read.kind === "match" ? read.arms[0]?.patterns[0] : undefined;
  return pattern?.kind === "tuple" || pattern?.kind === "variant" ? pattern.fields.findIndex((field) => field.kind === "binding") : -1;
};

// `m.conn.0` is a place: a local name, then positions or fields. Its read is the value the place holds.
const place = (source: SourceExpression, environment: Scope, inference: Readonly<InstanceType<typeof TypeInference>>): { readonly place: Place; readonly read: Expression } => {
  if (source.kind === "identifier") {
    const binding = environment.local(source.name);
    if (binding === undefined || binding.kind === "function") { return fail(source.loc, `${source.name} is not a local name`); }
    return { place: { binding, path: [] }, read: { loc: source.loc, type: binding.type, mode: modeOf(inference.resolve(binding.type)), kind: "reference", binding } };
  }
  if (source.kind !== "position" && source.kind !== "dottedAccess") { return fail(source.loc, "expected a place: a local name, then positions or fields"); }
  const inner = place(source.receiver, environment, inference);
  const read = fieldAccess(inner.read, source.kind === "position" ? source.index : source.member, { loc: source.loc, inference, environment });
  return { place: { binding: inner.place.binding, path: [...inner.place.path, fieldIndex(read)] }, read };
};

// What a source writes to let a name change, where it declares it. A parameter's mut gives the new value back to the caller.
const mutAdvice = ({ kind, name }: Binding): string => kind === "parameter" ? `write mut ${name} to give the new value back to the caller, or let mut ${name} = ${name} to change it here alone` : `write mut ${name}`;
// A place that is given a new value, by an assignment or as a mut argument: only a name declared mut is.
const mutPlace: typeof place = (source, environment, inference) => {
  const target = place(source, environment, inference);
  const { binding } = target.place;
  if (!binding.mutable) { throw new LumoSyntaxError(source.loc, `${binding.name} is not declared mut, so it keeps its value; ${mutAdvice(binding)}`, binding.loc); }
  return target;
};

const overlaps = (left: Place, right: Place): boolean => left.binding.name === right.binding.name && left.path.every((index, position) => right.path.length <= position || right.path[position] === index);

// A call's mut and let arguments name places that do not overlap; each let name is in scope after the call.
const bindPlaces = (args: readonly Argument[], environment: Scope, loc: Loc): readonly Argument[] => {
  const places = args.flatMap((arg) => arg.place === undefined ? [] : [arg.place]);
  for (const [index, current] of places.entries()) {
    if (places.slice(0, index).some((earlier) => overlaps(earlier, current))) { fail(loc, `${current.binding.name} is passed as mut or let twice in one call`); }
  }
  for (const current of places) { if (current.mode === "let") { environment.bindLocal(current.binding); } }
  return args;
};

// `mut t.0` passes a place in and takes its new value back; `let rest` names a new binding for the value passed out.
const modeArgument = (source: SourceExpression, { mode, slot }: { readonly mode: "value" | "mut" | "let"; readonly slot: Type }, { environment, inference }: { readonly environment: Scope; readonly inference: Readonly<InstanceType<typeof TypeInference>> }): Argument => {
  if (source.kind !== "modeArgument" || source.mode !== mode) { return fail(source.loc, mode === "value" ? "this parameter takes a value; write the argument without mut or let" : `this parameter is ${mode}; write ${mode} before the argument`); }
  const slotType = inference.resolve(slot);
  if (source.mode === "let" && source.place.kind === "identifier") {
    const binding: Binding = { kind: "local", name: source.place.name, type: slotType, loc: source.place.loc, mutable: source.mutable === true };
    return { expression: { loc: source.loc, type: { kind: "unit" }, mode: modeOf({ kind: "unit" }), kind: "unit" }, slotType, slotMode: modeOf(slotType), place: { binding, path: [], mode: "let" } };
  }
  const target = mutPlace(source.place, environment, inference);
  inference.unify(slot, target.read.type, source.loc);
  return { expression: target.read, slotType, slotMode: modeOf(slotType), place: { ...target.place, mode: "mut" } };
};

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
    // An integer pattern covers no type: a match of an integer needs `_` or a name, whatever values it lists.
    const witness = this.missing(matrix.flatMap(([head, ...tail]) => head.kind === "variant" || head.kind === "integer" ? [] : [tail]), types);
    if (witness === undefined) { return undefined; }
    return [absent === undefined ? "_" : render(absent, absent.fields.map(() => "_")), ...witness];
  },
};
// A variant pattern names its enum as `Color.red`, or as `util.Color.red` for an enum of an imported module.
const importedVariantPathLength = 3;
// `util.Point { x }` matches a struct an imported module declares, as `util.Point.Point { x }` does.
const structPath = (path: readonly string[], environment: Scope): readonly string[] => path.length === importedVariantPathLength - 1 && environment.imported(path[0] ?? "") !== undefined ? [...path, path[1] ?? ""] : path;
// `Unit` alone matches the struct of that name rather than binding a variable.
const unitStruct = (source: SourcePattern, type: Type, environment: Scope): Pattern | undefined => {
  if (source.kind !== "variablePattern" || type.kind !== "enum" || type.definition.name !== source.name || !isStruct(type.definition) || environment.enums.get(source.name) !== type.definition) { return undefined; }
  const [variant] = type.definition.variants;
  return variant.style === "unitFields" ? { kind: "variant", loc: source.loc, type, variant, fields: [] } : undefined;
};
// The enum a pattern path names when an imported module declares it, and the path's enum and variant names.
const patternPath = (source: readonly string[], environment: Scope): { readonly imported: EnumDefinition | undefined; readonly names: readonly string[] } => {
  const path = structPath(source, environment);
  const imported = path.length === importedVariantPathLength ? environment.imported(path[0] ?? "")?.enums.get(path[1] ?? "") : undefined;
  return { imported, names: imported === undefined ? path : path.slice(1) };
};
const variantFor = (source: Extract<SourcePattern, { readonly kind: "variantPattern" }>, type: Type, environment: Scope): VariantDefinition => {
  const { imported, names: [enumName, variantName, ...tail] } = patternPath(source.path, environment);
  if (type.kind !== "enum" || tail.length > 0 || enumName !== type.definition.name || (imported !== undefined && imported !== type.definition)) { return fail(source.loc, `unknown variant ${source.path.join(".")} for ${typeName(type)}`); }
  const variant = type.definition.variants.find((candidate) => candidate.name === variantName);
  if (variant === undefined) { return fail(source.loc, `unknown variant ${source.path.join(".")}`); }
  if (source.fields.kind !== variant.style) { fail(source.loc, `wrong pattern field form for ${source.path.join(".")}`); }
  return variant;
};
const namedFields = <Field extends { readonly name: string; readonly loc: Loc }>(fields: readonly Field[], variant: VariantDefinition, options: { readonly loc: Loc; readonly rest?: boolean }): readonly Field[] => {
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
const patternSources = (source: Extract<SourcePattern, { readonly kind: "variantPattern" }>, variant: VariantDefinition): readonly (SourcePattern | undefined)[] => {
  const { fields } = source;
  if (fields.kind === "unitFields") { return []; }
  if (fields.kind === "positionalFields") { return fields.fields; }
  namedFields(fields.fields, variant, { loc: source.loc, rest: fields.rest !== undefined });
  return variant.fields.map((field) => fields.fields.find((candidate) => candidate.name === field.name)?.pattern);
};
// The patterns of a variant pattern's fields. A named field pattern names the fields it lists, `..` aside; a positional
// Pattern names every position, even as `_`.
const visiblePatterns = (source: Extract<SourcePattern, { readonly kind: "variantPattern" }>, { definition, variant }: { readonly definition: EnumDefinition; readonly variant: VariantDefinition }, environment: Scope): readonly (SourcePattern | undefined)[] => {
  const patterns = patternSources(source, variant);
  const positional = source.fields.kind === "positionalFields";
  const indices = variant.fields.flatMap((_field, index) => positional || patterns[index] !== undefined ? [index] : []);
  requireVisible({ definition, variant, indices }, environment, (field, module) => ({ loc: source.loc, message: `${field} of ${definition.name} is priv to module ${module}; a pattern outside it cannot name it${positional ? ", even as _" : ""}` }));
  return patterns;
};
const missingPattern = (patterns: readonly Pattern[], type: Type): string | undefined => coverage.missing(patterns.map((pattern) => [pattern]), [type])?.[0];
export { bindPlaces, fieldAccess, isStruct, missingPattern, modeArgument, mutPlace, namedFields, patternSources, place, requireVisible, unitStruct, variantFor, visiblePatterns };
