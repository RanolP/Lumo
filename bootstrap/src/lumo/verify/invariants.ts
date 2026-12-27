/* oxlint-disable typescript/prefer-readonly-parameter-types -- a proof fills in the frames, facts and sorts it is given */
// The where of struct values (lumo.typ, where의 증명): what a value that arrives gives as facts and what one that leaves has
// To prove. A value is suspect while this fn has made or assigned it, or part of it, and it may not satisfy its where: it
// Lends no where as a fact, and it is checked wherever it leaves.
import type { EnumDefinition, Type } from "#src/lumo/typing/types.ts";
import { decide, demandWhere } from "#src/lumo/verify/obligation.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import type { Evaluator } from "#src/lumo/verify/evaluate.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import { substitute } from "#src/lumo/typing/types.ts";
import { typeKey } from "#src/lumo/verify/sorts.ts";

interface Part { readonly term: Term; readonly type: Type }
// Where a leaving value is, and the types of the values it is inside, which a walk does not enter again.
interface Exit { readonly loc: Loc; readonly seen: ReadonlySet<string> }
type Struct = Extract<Type, { readonly kind: "enum" }>;

const suspect = (at: Evaluator, term: Term): boolean => at.context.suspects.has(term) || (term.kind === "field" && suspect(at, term.arg));

// A struct or a tuple, which a field assignment builds again; an enum's value is checked as it is built.
const single = (type: Type): boolean => type.kind === "tuple" || (type.kind === "enum" && type.definition.variants.length === 1);

const fieldTypes = (type: Type): readonly Type[] => {
  if (type.kind === "tuple") { return type.elements; }
  if (type.kind !== "enum" || type.definition.variants.length !== 1) { return []; }
  const replacements = new Map(type.definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
  return type.definition.variants[0].fields.map((field) => substitute(field.type, replacements));
};

// The fields of a struct's or a tuple's value.
const parts = (at: Evaluator, term: Term, type: Type): readonly Part[] => {
  const sort = at.sortOf(type);
  const found = at.typed(type);
  if (sort.kind !== "data") { return []; }
  const variant = found.kind === "enum" ? found.definition.variants[0]?.name ?? "" : "tuple";
  return fieldTypes(found).map((field, index): Part => ({ type: field, term: { kind: "field", data: sort.name, variant, field: at.context.sorts.field(sort.name, variant, index), arg: term } }));
};

const invariantOver = (at: Evaluator, type: Struct, term: Term): { readonly name: string; readonly goal: () => Term } | undefined => {
  const invariant = at.context.program.invariant(type);
  if (invariant === undefined) { return undefined; }
  const goal = (): Term => {
    const env = new Map(parts(at, term, type).map((part, index): readonly [Binding, Term] => [invariant.fields[index], part.term]));
    const types = new Map(invariant.definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
    return at.specification(env, types).condition(invariant.condition);
  };
  return { name: type.definition.name, goal };
};

const holding = (at: Evaluator, term: Term, type: Type): ReturnType<typeof invariantOver> => {
  const found = at.typed(type);
  return found.kind === "enum" ? invariantOver(at, found, term) : undefined;
};

// A value that comes from elsewhere was checked where it left, and so were the structs in it.
const entered = (at: Evaluator, { term, type }: Part, seen: ReadonlySet<string> = new Set()): void => {
  const key = typeKey(at.typed(type));
  if (at.spec || seen.has(key) || suspect(at, term)) { return; }
  const own = holding(at, term, type);
  if (own !== undefined) { at.assume(own.goal()); }
  const within = new Set([...seen, key]);
  for (const part of parts(at, term, type)) { entered(at, part, within); }
};

// Proves the where of a value that leaves, and of the structs in it.
const leaves = (at: Evaluator, { term, type }: Part, { loc, seen }: Exit): void => {
  const key = typeKey(at.typed(type));
  if (at.spec || seen.has(key) || !suspect(at, term)) { return; }
  const own = holding(at, term, type);
  if (own !== undefined) { at.context.scoped(() => { demandWhere(at.context, at.path, { goal: own.goal(), name: own.name, value: term, loc }); }); }
  const within = new Set([...seen, key]);
  for (const part of parts(at, term, type)) { leaves(at, part, { loc, seen: within }); }
};

const heldBy = (definition: Readonly<EnumDefinition>): readonly Type[] => definition.variants.flatMap((variant) => variant.fields.map((field) => field.type));

// Whether a value of the type holds one whose where must hold.
const holdsInvariant = (at: Evaluator, type: Type, seen = new Set<EnumDefinition>()): boolean => {
  if (type.kind === "tuple") { return type.elements.some((element) => holdsInvariant(at, element, seen)); }
  if (type.kind !== "enum") { return false; }
  if (at.context.program.invariant(type) !== undefined || type.arguments.some((argument) => holdsInvariant(at, argument, seen))) { return true; }
  if (seen.has(type.definition)) { return false; }
  seen.add(type.definition);
  return heldBy(type.definition).some((field) => holdsInvariant(at, field, seen));
};

// A struct or tuple built here is suspect when it holds a suspect value, or its where is not known to hold here. A where
// Known here is a fact from here on: asking costs no error, and a value that is whole again is as any other.
const built = (at: Evaluator, term: Extract<Term, { readonly kind: "construct" }>, type: Type): void => {
  if (at.spec || !single(type)) { return; }
  const goal = holding(at, term, type)?.goal();
  const known = goal === undefined || decide(at.context, at.path, goal).proved;
  if (known && goal !== undefined) { at.assume(goal); }
  // A suspect number or Bool holds no struct whose where could be broken.
  const fields = fieldTypes(type);
  if (!known || term.args.some((arg, index) => holdsInvariant(at, fields[index]) && suspect(at, arg))) { at.context.suspects.add(term); }
};

export { built, entered, holdsInvariant, leaves, suspect };
