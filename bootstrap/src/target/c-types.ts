import type { CapDeclaration, Type } from "#src/lipir/syntax.ts";
import type { Declared, Of } from "#src/lipir/types.ts";
import { cInteger, containerType } from "#src/target/c-width.ts";
import { expand, fnMayAbort, orderedKeyedEntries, substitute } from "#src/lipir/types.ts";
import type { Cases } from "#src/syntax.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { alternatives } from "#src/lipir/subtype.ts";
import { dispatch } from "#src/syntax.ts";
import { sumRepresentation } from "#src/target/sum-types.ts";
import { tagDiscriminant } from "#src/types/integers.ts";
import { typeText } from "#src/lipir/type-text.ts";

// LIPIR's types as C (lipir.typ 백엔드 C): integers and tags are C integers, records are structs and sums tagged unions,
// All passed by value; cells, Strings, Regions, function values, keyed records and caps are pointers to counted cells.
// A type parameter's values have no C type: they live in bytes the type's witness sizes, and move by address.

// A field of a struct or union, a case of a sum with its tag, or an entry of a keyed record with its key.
interface CField { readonly name: string; readonly type: CType; readonly tag?: string; readonly key?: string }

// What calling a function value passes: its evidence record, a witness per type parameter, and its parameters, and what
// It returns; a result without a C type is written through `output`.
interface CSignature { readonly evidence: CType; readonly types: readonly string[]; readonly parameters: readonly CType[]; readonly result: CType; readonly aborts: boolean }

// `plain` values need no dup or drop; `pointer` values are counted cells. `generic` values have no C type.
interface CType {
  readonly key: string;
  readonly source: Type;
  readonly kind: "plain" | "pointer" | "generic" | "record" | "sum" | "closure" | "keyed";
  readonly native?: string;
  readonly witness?: string;
  readonly fields: readonly CField[];
  readonly signature?: CSignature;
}

// The built-in types besides integers, with their C type and witness.
const builtins: ReadonlyMap<string, readonly [string, string, CType["kind"]]> = new Map([["String", ["LumoString *", "string", "pointer"]], ["Region", ["LumoRegion *", "region", "pointer"]], ["Block", ["LumoBlock", "block", "plain"]]]);

const unitType = (source: Type): CType => ({ key: "()", source, kind: "plain", native: "LumoUnit", witness: "&lumo_w_unit", fields: [] });
// A boundary, a hole and a token are addresses LIPIR does not count.
const address = (source: Type, native: string): CType => ({ key: typeText(source), source, kind: "plain", native, witness: "&lumo_w_address", fields: [] });

// A type's C identity: named types expand, every cell is a cell pointer and every function value a closure, and a sum's
// Alternatives are a set, so types that differ only in how they are written share one C type.
const canonical = (declared: Readonly<Declared>, type: Type): string => {
  const inner = (item: Type): string => canonical(declared, item);
  const cases: Cases<Type, string> = {
    cell: () => "cell",
    fn: () => "fn",
    forall: () => "fn",
    cap: (source) => `cap ${source.name}`,
    record: (source) => source.items.length === 0 ? "()" : `(${source.items.map((item) => inner(item)).join(", ")})`,
    union: (source) => [...new Set(alternatives(declared, source).map((item) => inner(item)))].toSorted().join(" | "),
    keyed: (source) => `{${source.entries.map((entry) => `${entry.key}: ${inner(entry.type)}`).toSorted().join(", ")}}`,
    boundary: () => "boundary",
    hole: () => "hole",
    token: () => "token",
    never: () => "()",
    builtin: typeText,
    int: typeText,
    float: typeText,
    named: typeText,
    tag: typeText,
    var: typeText,
  };
  return dispatch(expand(declared, type), cases);
};

// Mirror lumo.c's environment() with C constants: an environment cell's Block length, when every value it holds has a C
// Type. The cell holds each value's witness as a pointer in its field, so the witnesses add nothing more.
const environmentLayout = (prefix: string, captures: readonly CType[]): string | undefined => {
  if (captures.some((type) => type.native === undefined)) {return undefined;}
  const parts = captures.map((type) => ` + LUMO_ALIGN_CONSTANT(sizeof(${type.native}))`);
  return `(LUMO_ALIGN_CONSTANT(${prefix} + ${captures.length} * sizeof(LumoField))${parts.join("")})`;
};
const cellLayout = (payload: CType): string | undefined => environmentLayout("sizeof(LumoEnv)", [payload]);

// Lumo names may hold characters C identifiers cannot; each becomes its code point between underscores.
const hexadecimal = 16;
const cIdentifier = (name: string): string => name.replaceAll(/[^A-Za-z0-9_]/gu, (character) => `_${character.codePointAt(0)?.toString(hexadecimal) ?? ""}_`);

// A prototype's parameters: the function value or environment it runs in, its evidence, its witnesses, its output and
// Its parameters. Every function takes `self` and its evidence untyped, so any function can be a function value's code
// And functions whose operands match can tail-call each other.
const prototypeParameters = (shape: Readonly<CSignature>, names = true): readonly string[] => {
  const name = (text: string): string => names ? ` ${text}` : "";
  return [
    `void *${names ? "self" : ""}`,
    `const void *${names ? "evidence" : ""}`,
    ...shape.types.map((_parameter, index) => `const LumoWitness *${name(`type_${index}`)}`),
    ...shape.result.native === undefined ? [`void *${name("output")}`] : [],
    ...shape.parameters.map((type, index) => type.native === undefined ? `const void *${name(`arg_${index}`)}` : `${type.native}${name(`arg_${index}`)}`),
  ];
};
// A form that may abort returns the boundary it aborted to beside its result (lipir.typ 백엔드 C): a native result in a
// LumoReturn_ struct with the boundary in `aborted`, and a result written through `output` as the boundary alone. Either
// Is NULL when the function returned.
const returning = (native: string): string => `LumoReturn_${cIdentifier(native.replaceAll(" ", ""))}`;
const resultC = (shape: Readonly<CSignature>): string => {
  if (!shape.aborts) {return shape.result.native ?? "void";}
  return shape.result.native === undefined ? "const LumoBoundary *" : returning(shape.result.native);
};
// The statement that returns from a function of form `shape`, with `value` when its result is native.
const returnC = (shape: Readonly<CSignature>, value: string): string => {
  if (shape.result.native === undefined) {return shape.aborts ? "return NULL;" : "return;";}
  return shape.aborts ? `return (${resultC(shape)}){${value}, NULL};` : `return ${value};`;
};
// The statement that leaves a function of form `shape` with the abort to `boundary`.
const abortC = (shape: Readonly<CSignature>, boundary: string): string => shape.result.native === undefined ? `return ${boundary};` : `return (${resultC(shape)}){.aborted = ${boundary}};`;

// What the rest of the backend reads of the program's C types.
interface CTypeTable {
  readonly declarations: readonly string[];
  readonly pointerWidth: PointerWidth;
  readonly declared: Readonly<Declared>;
  readonly fresh: (prefix: string) => string;
  readonly tag: (name: string) => number;
  readonly emitDeclaration: (...lines: readonly string[]) => void;
  readonly returning: (shape: Readonly<CSignature>) => CSignature;
  readonly lower: (type: Type) => CType;
  readonly payload: (cell: Type) => { readonly type: CType; readonly layout?: string };
  readonly cap: (name: string) => CType;
}

class CTypes implements CTypeTable {
  public readonly declarations: string[] = [];
  public readonly pointerWidth: PointerWidth;
  public readonly declared: Readonly<Declared>;
  private readonly cache = new Map<string, CType>();
  private readonly tags = new Map<string, number>();
  private readonly returns = new Set<string>();
  private next = 0;

  private readonly cases: Cases<Type, (source: Type) => CType> = {
    int: (type) => () => this.integer(type),
    float: (type) => (source) => ({ key: type.name, source, kind: "plain", native: type.name === "f32" ? "float" : "double", witness: `&lumo_w_${type.name}`, fields: [] }),
    builtin: (type) => (source) => {
      const found = builtins.get(type.name);
      if (found === undefined) {throw new Error(`C representation of ${type.name} is undecided`);}
      const [native, table, kind] = found;
      return { key: type.name, source, kind, native, witness: `&lumo_w_${table}`, fields: [] };
    },
    never: () => (source) => unitType(source),
    var: (type) => (source) => ({ key: `var ${type.name}`, source, kind: "generic", fields: [] }),
    named: () => () => {throw new Error("internal error: a named C type was not expanded");},
    tag: () => (source) => ({ key: typeText(source), source, kind: "plain", native: "int", witness: "&lumo_w_tag", fields: [] }),
    record: (type) => (source) => type.items.length === 0 ? unitType(source) : this.compound(source, type.items.map((item, index) => ({ name: `field_${index}`, type: this.lower(item) })), false),
    union: () => (source) => this.sum(source),
    cell: () => (source) => ({ key: typeText(source), source, kind: "pointer", native: "LumoMu *", witness: "&lumo_w_pointer", fields: [] }),
    keyed: (type) => (source) => this.keyed(source, orderedKeyedEntries(type.entries).map((entry, index) => ({ name: `slot_${index}`, key: entry.key, type: this.lower(entry.type) }))),
    cap: (type) => () => this.cap(type.name),
    fn: (type) => (source) => this.closure(source, type, []),
    forall: (type) => (source) => {
      const body = expand(this.declared, type.body);
      if (body.kind !== "fn") {throw new Error(`C representation of ${typeText(source)} is undecided`);}
      return this.closure(source, body, type.parameters);
    },
    boundary: () => (source) => address(source, "const LumoBoundary *"),
    hole: () => (source) => address(source, "void *"),
    token: () => (source) => address(source, "LumoHeader *"),
  };

  public constructor(declared: Readonly<Declared>, pointerWidth: PointerWidth) {
    this.declared = declared;
    this.pointerWidth = pointerWidth;
  }

  public fresh(prefix: string): string {
    const name = `lumo_${prefix}_${this.next}`;
    this.next += 1;
    return name;
  }

  // A tag with a discriminant is that integer; LTIR keeps such tags out of unions with any other tag.
  public tag(name: string): number {
    const value = tagDiscriminant(name);
    if (value !== undefined) {return Number(value);}
    const found = this.tags.get(name) ?? this.tags.size;
    this.tags.set(name, found);
    return found;
  }

  // Declares the struct a form that may abort returns its native result in, once per result type.
  public returning(shape: Readonly<CSignature>): CSignature {
    const { native } = shape.result;
    if (shape.aborts && native !== undefined && !this.returns.has(native)) {
      this.returns.add(native);
      this.emitDeclaration(`typedef struct { ${native} value; const LumoBoundary *aborted; } ${returning(native)};`);
    }
    return shape;
  }

  public emitDeclaration(...lines: readonly string[]): void {
    this.declarations.push(...lines);
  }

  public lower(type: Type): CType {
    const source = expand(this.declared, type);
    const key = canonical(this.declared, source);
    if (key === "fn") {return dispatch(source, this.cases)(source);}
    const found = this.cache.get(key) ?? dispatch(source, this.cases)(source);
    this.cache.set(key, found);
    return found;
  }

  // The payload a cell holds, and the length of the Block a cell of it takes when that is a C constant.
  public payload(cell: Type): { readonly type: CType; readonly layout?: string } {
    const source = expand(this.declared, cell);
    if (source.kind !== "cell") {throw new Error(`internal error: ${typeText(cell)} is no cell`);}
    const type = this.lower(source.name === undefined ? source.body : substitute(source.body, new Map([[source.name, source]])));
    const layout = cellLayout(type);
    return layout === undefined ? { type } : { type, layout };
  }

  // A cap's slots hold its operations at the cap's own parameters, so every instance shares one layout.
  public cap(name: string): CType {
    const key = `cap ${name}`;
    const known = this.cache.get(key);
    if (known !== undefined) {return known;}
    const declaration = this.declared.caps.get(name);
    if (declaration === undefined) {throw new Error(`internal error: cap ${name} is not declared`);}
    return this.capType(declaration);
  }

  private capType(declaration: Readonly<CapDeclaration>): CType {
    const { name } = declaration;
    const key = `cap ${name}`;
    const struct = `struct lumo_cap_${cIdentifier(name)}`;
    // An operation may take the cap itself as evidence, so the cap is known before its slots are.
    const fields: CField[] = [];
    const type: CType = { key, source: { kind: "cap", name, args: declaration.parameters.map((parameter): Type => ({ kind: "var", name: parameter })) }, kind: "keyed", native: `${struct} *`, witness: "&lumo_w_pointer", fields };
    this.cache.set(key, type);
    this.emitDeclaration(`${struct};`);
    fields.push(...this.capFields(declaration));
    this.emitDeclaration(`${struct} { LumoEnv env; ${type.fields.map((field) => `${field.type.native} ${field.name};`).join(" ")} };`);
    return type;
  }

  private capFields(declaration: Readonly<CapDeclaration>): readonly CField[] {
    return declaration.operations.toSorted((left, right) => left.key.localeCompare(right.key)).map((operation, index) => ({ name: `slot_${index}`, key: operation.key, type: this.lower(declaration.parameters.length === 0 ? operation.type : { kind: "forall", parameters: declaration.parameters, body: operation.type }) }));
  }

  private integer(type: Of<"int">): CType {
    const native = cInteger(type.name);
    if (type.name === "usize" || type.name === "isize") {this.emitDeclaration(`_Static_assert(${type.name === "usize" ? `SIZE_MAX == UINT${this.pointerWidth}_MAX` : `PTRDIFF_MAX == INT${this.pointerWidth}_MAX`}, "Lumo pointer width must be ${this.pointerWidth}");`);}
    return { key: type.name, source: type, kind: "plain", native, witness: `&lumo_w_${containerType(type.name)}`, fields: [] };
  }

  private sum(source: Type): CType {
    const representation = sumRepresentation(this.declared, source, "C");
    if (representation.kind === "tags") {return { key: typeText(source), source, kind: "plain", native: "int", witness: "&lumo_w_tag", fields: [] };}
    return this.compound(source, representation.cases.map(({ type, tag }, index) => ({ name: `case_${index}`, type: this.lower(type), tag })), true);
  }

  private compound(source: Type, fields: readonly CField[], sum: boolean): CType {
    const name = this.fresh(sum ? "sum" : "record");
    const native = fields.every((field) => field.type.native !== undefined) ? name : undefined;
    if (native !== undefined) {
      const members = fields.map((field) => `${field.type.native} ${field.name};`).join(" ");
      const entries = fields.map((field) => `{${field.type.witness}, offsetof(${name}, ${field.name}), ${field.tag === undefined ? 0 : this.tag(field.tag)}}`);
      this.emitDeclaration(`typedef ${sum ? "union" : "struct"} { ${members} } ${name};`, `static const LumoField ${name}_fields[] = {${entries.join(", ")}};`, `static const LumoWitness ${name}_w = {sizeof(${name}), _Alignof(${name}), lumo_aggregate_dup, lumo_aggregate_drop, ${fields.length}, ${name}_fields, ${sum}};`);
    }
    return { key: typeText(source), source, kind: sum ? "sum" : "record", ...native !== undefined && { native, witness: `&${name}_w` }, fields };
  }

  private keyed(source: Type, fields: readonly CField[]): CType {
    const name = this.fresh("keyed");
    this.emitDeclaration(`typedef struct { LumoEnv env; ${fields.map((field) => `${field.type.native ?? "void *"} ${field.name};`).join(" ")} } ${name};`);
    return { key: typeText(source), source, kind: "keyed", native: `${name} *`, witness: "&lumo_w_pointer", fields };
  }

  // Every function value is a LumoClosure; a call casts its code to the prototype the value's type gives. Its form may
  // Abort when its type may (fnMayAbort): a function that is not `fn!` may still perform an operation whose clause aborts.
  private closure(source: Type, type: Of<"fn">, types: readonly string[]): CType {
    const signature = this.returning({ evidence: this.lower(type.evidence), types, parameters: type.parameters.map((item) => this.lower(item)), result: this.lower(type.result), aborts: fnMayAbort(this.declared, type) });
    return { key: "fn", source, kind: "closure", native: "LumoClosure *", witness: "&lumo_w_pointer", fields: [], signature };
  }
}

const shapeOf = (type: CType): CSignature => {
  if (type.signature === undefined) {throw new Error(`internal error: ${type.key} has no C signature`);}
  return type.signature;
};

export { CTypes, abortC, canonical, cIdentifier, environmentLayout, prototypeParameters, resultC, returnC, shapeOf };
export type { CField, CSignature, CType, CTypeTable };
