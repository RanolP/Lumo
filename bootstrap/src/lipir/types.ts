import type { CapDeclaration, Program, Type, TypeDeclaration } from "#src/lipir/syntax.ts";
import type { Cases } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";
import { isTargetType } from "#src/types/target-types.ts";

// What LIPIR's types mean: substitution, the declarations a named type or cap stands for, and unfolding a cell.

type Substitution = Readonly<ReadonlyMap<string, Type>>;
type Of<Kind extends Type["kind"]> = Extract<Type, { readonly kind: Kind }>;

// The declarations a program's types refer to.
interface Declared { readonly types: Readonly<ReadonlyMap<string, TypeDeclaration>>; readonly caps: Readonly<ReadonlyMap<string, CapDeclaration>> }

const declared = (program: Readonly<Pick<Program, "types" | "caps">>): Declared => ({ types: new Map(program.types.map((item) => [item.name, item])), caps: new Map(program.caps.map((item) => [item.name, item])) });

const orderedKeyedEntries = <Entry extends { readonly key: string }>(entries: readonly Entry[]): readonly Entry[] => entries.toSorted((left, right) => left.key.localeCompare(right.key));

const without = (by: Substitution, names: readonly string[]): Substitution => new Map([...by].filter((entry: readonly [string, Type]) => !names.includes(entry[0])));

// Substitution recurses through its case table, so the table and the method that dispatches to it live together.
class Substituter {
  private readonly cases: Cases<Type, (by: Substitution) => Type> = {
    int: (type) => () => type,
    float: (type) => () => type,
    builtin: (type) => () => type,
    never: (type) => () => type,
    tag: (type) => () => type,
    var: (type) => (by) => by.get(type.name) ?? type,
    named: (type) => (by) => ({ ...type, args: type.args.map((item) => this.apply(item, by)) }),
    cap: (type) => (by) => ({ ...type, args: type.args.map((item) => this.apply(item, by)) }),
    record: (type) => (by) => ({ ...type, items: type.items.map((item) => this.apply(item, by)) }),
    union: (type) => (by) => ({ ...type, items: type.items.map((item) => this.apply(item, by)) }),
    cell: (type) => (by) => ({ ...type, body: this.apply(type.body, type.name === undefined ? by : without(by, [type.name])) }),
    keyed: (type) => (by) => ({ ...type, entries: type.entries.map((entry) => ({ ...entry, type: this.apply(entry.type, by) })) }),
    fn: (type) => (by) => ({ ...type, evidence: this.apply(type.evidence, by), parameters: type.parameters.map((item) => this.apply(item, by)), result: this.apply(type.result, by) }),
    forall: (type) => (by) => ({ ...type, body: this.apply(type.body, without(by, type.parameters)) }),
    boundary: (type) => (by) => ({ ...type, value: this.apply(type.value, by) }),
    hole: (type) => (by) => ({ ...type, value: this.apply(type.value, by) }),
    token: (type) => (by) => ({ ...type, cell: this.apply(type.cell, by) }),
  };

  public apply(type: Type, by: Substitution): Type {
    return by.size === 0 ? type : dispatch(type, this.cases)(by);
  }
}

const substituter = new Substituter();
const substitute = (type: Type, by: Substitution): Type => substituter.apply(type, by);

const binding = (parameters: readonly string[], args: readonly Type[]): Substitution => new Map(parameters.flatMap((name, index) => {
  const argument = args.at(index);
  return argument === undefined ? [] : [[name, argument] as const];
}));

// A named type's declaration at its arguments, until the type is no longer named.
const expand = (declarations: Readonly<Declared>, type: Type): Type => {
  if (type.kind !== "named") {return type;}
  const declaration = declarations.types.get(type.name);
  // A type the target keeps for itself is not taken apart.
  if (declaration === undefined && isTargetType(type.name)) {return type;}
  if (declaration === undefined) {throw new Error(`internal error: LIPIR type ${type.name} is not declared`);}
  return expand(declarations, substitute(declaration.body, binding(declaration.parameters, type.args)));
};

// What a cell holds: its body, where the cell's name stands for the cell again.
const unfold = (cell: Of<"cell">): Type => cell.name === undefined ? cell.body : substitute(cell.body, new Map([[cell.name, cell]]));

// The type of a cap's operation slot at the cap's arguments.
const operation = (declarations: Readonly<Declared>, cap: Of<"cap">, key: string): Type | undefined => {
  const declaration = declarations.caps.get(cap.name);
  const found = declaration?.operations.find((entry) => entry.key === key);
  return declaration === undefined || found === undefined ? undefined : substitute(found.type, binding(declaration.parameters, cap.args));
};

// A forall at type arguments; a type that is not a forall takes none.
const instantiate = (type: Type, args: readonly Type[]): Type | undefined => {
  if (type.kind !== "forall") {return args.length === 0 ? type : undefined;}
  return type.parameters.length === args.length ? substitute(type.body, binding(type.parameters, args)) : undefined;
};

// The caps evidence of this type names, or undefined for evidence of a type variable, which may name any cap.
const evidenceCaps = (declarations: Readonly<Declared>, type: Type): readonly string[] | undefined => {
  const expanded = expand(declarations, type);
  if (expanded.kind === "keyed") {
    const named = expanded.entries.map((entry) => evidenceCaps(declarations, entry.type));
    return named.includes(undefined) ? undefined : named.flatMap((names) => names ?? []);
  }
  if (expanded.kind === "cap") {return [expanded.name];}
  return expanded.kind === "var" ? undefined : [];
};

// Whether performing through a cap may abort (lipir.typ abort): one of its operations is fn!, or takes evidence of a cap
// That may abort. A cap the program does not declare may, and so does evidence of a type variable.
const capMayAbort = (declarations: Readonly<Declared>, name: string, seen: Readonly<ReadonlySet<string>> = new Set()): boolean => {
  const declaration = declarations.caps.get(name);
  if (declaration === undefined) {return true;}
  if (seen.has(name)) {return false;}
  const inner = new Set([...seen, name]);
  return declaration.operations.some(({ type }) => {
    const slot = type.kind === "forall" ? type.body : type;
    const caps = slot.kind === "fn" ? evidenceCaps(declarations, slot.evidence) : [];
    return slot.kind === "fn" && (slot.aborts || caps === undefined || caps.some((cap) => capMayAbort(declarations, cap, inner)));
  });
};

const evidenceMayAbort = (declarations: Readonly<Declared>, type: Type): boolean => evidenceCaps(declarations, type)?.some((cap) => capMayAbort(declarations, cap)) ?? true;

// Whether a function of this type may abort: it is fn!, its evidence or a cap parameter names a cap that may abort, or
// It installs a handler, which takes its with's boundary.
const fnMayAbort = (declarations: Readonly<Declared>, type: Of<"fn">): boolean => type.aborts || evidenceMayAbort(declarations, type.evidence) || type.parameters.some((parameter) => parameter.kind === "boundary" || parameter.kind === "cap" && capMayAbort(declarations, parameter.name));

export { declared, expand, fnMayAbort, instantiate, operation, orderedKeyedEntries, substitute, unfold };
export type { Declared, Of, Substitution };
