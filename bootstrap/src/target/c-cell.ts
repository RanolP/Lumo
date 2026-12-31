import type { CSignature, CType } from "#src/target/c-types.ts";
import type { Expr, LipirFunction, Type } from "#src/lipir/syntax.ts";
import { addressOf, fieldOf, generic, held, storage, witness } from "#src/target/c-values.ts";
import { binding, instantiatedShape, prototypeOf } from "#src/target/c-represent.ts";
import { caseTag, cellCall, define, functionName, functionShape, localName, operation, someBlock, staticClosure } from "#src/target/c-program.ts";
import { codeIn, represent } from "#src/target/c-convert.ts";
import { environmentLayout, shapeOf } from "#src/target/c-types.ts";
import { expand, instantiate, substitute } from "#src/lipir/types.ts";
import type { CValue } from "#src/target/c-values.ts";
import type { Emitting } from "#src/target/c-emitting.ts";
import { allocFree } from "#src/target/c-text.ts";

// LIPIR cells and function values as C (lipir.typ 백엔드 C): what an Alloc builds, or the frame when a cell is local.

type Of<Kind extends Expr["kind"]> = Extract<Expr, { readonly kind: Kind }>;
type Fn = Extract<Type, { readonly kind: "fn" }>;
// The callee of a call: its C code, `self` and form, its LIPIR type, the witnesses it is handed, and a function value
// The call releases after it.
interface Callee {
  readonly code: string;
  readonly self: string;
  readonly shape: CSignature;
  readonly fn: Fn;
  readonly witnesses: readonly string[];
  readonly release?: CValue;
}

// The code a function value runs and the C form it has.
interface Form { readonly code: string; readonly ctype: CType }

const throughs = new WeakMap<object, string>();
const staticClosures = new WeakMap<object, Map<string, string>>();

const array = (kind: string, items: readonly string[]): string => items.length === 0 ? "NULL" : `(${kind}[]){${items.join(", ")}}`;

class CellBuilder {
  private readonly emitting: Emitting;

  public constructor(emitting: Readonly<Emitting>) {
    this.emitting = emitting;
  }

  private get owner(): Emitting["owner"] {
    return this.emitting.owner;
  }

  // What a cell holds, read in place.
  public payloadOf(cell: Readonly<CValue>): CValue {
    const { type } = this.owner.types.payload(cell.type);
    const address = `lumo_capture((const LumoEnv *)(${cell.expression}), 0)`;
    return { expression: generic(type) ? `((unsigned char *)${address})` : `(*(${type.native} *)${address})`, type: type.source, ctype: type };
  }

  public built(expr: Of<"new">): CValue {
    const payload = this.owner.types.payload(expr.type);
    const value = held(this.owner, this.owner.take(expr.value, payload.type.source, true));
    const allocator = this.allocator(expr.alloc);
    const token = this.token(expr.reuse, payload.layout);
    if (expr.local === true && payload.layout !== undefined) {return this.frameCell(expr.type, { layout: payload.layout, value });}
    const name = this.owner.types.fresh("cell");
    this.owner.line(`LumoMu *${name} = lumo_roll(${allocator}, ${witness(this.owner, payload.type.source)}, ${addressOf(value)}, ${token});`);
    return { expression: name, type: expr.type, ctype: this.owner.types.lower(expr.type) };
  }

  public unroll(expr: Of<"unroll">): CValue {
    const { value, owned } = this.emitting.expr(expr.cell);
    const kept = held(this.owner, value);
    if (!owned) {this.owner.line(`lumo_retain(${kept.expression});`);}
    const { type } = this.owner.types.payload(kept.type);
    const target = storage(this.owner, type.source, "unrolled");
    this.owner.line(`lumo_unroll(${witness(this.owner, type.source)}, ${addressOf(target)}, ${kept.expression});`);
    return target;
  }

  public hole(expr: Of<"hole">): CValue {
    const payload = this.payloadOf(held(this.owner, this.emitting.expr(expr.cell).value));
    const tag = expr.cell.kind === "var" ? this.owner.cellTags.get(expr.cell.name) : undefined;
    const fields = payload.ctype.kind === "sum" ? payload.ctype.fields : [];
    const selected = fields.findIndex((field) => tag === undefined ? field.type.fields.length > expr.index : field.tag === tag);
    const found = fieldOf(this.owner, payload, { index: expr.index, ...selected !== -1 && { selected } });
    const type: Type = { kind: "hole", value: expr.type };
    return { expression: `((void *)${generic(found.ctype) ? found.expression : `&${found.expression}`})`, type, ctype: this.owner.types.lower(type) };
  }

  // A function value: a static cell when it binds nothing, and otherwise an environment cell holding what it binds and
  // The witnesses of the type arguments it fixes, from its Alloc or in the frame. A value with no fixed type arguments
  // Is built with code in the form `expected` gives, so it needs no adapter around it.
  public closure(expr: Of<"closure">, expected: Type | undefined): CValue {
    const item = this.owner.program.functions.get(expr.code);
    if (item === undefined) {throw new Error(`internal error: no LIPIR function ${expr.code}`);}
    const by = binding(item.typeParameters, expr.typeArguments ?? []);
    // The code takes the fixed type parameters' values as bytes; their sources name the types they are fixed at.
    const signature = instantiatedShape(functionShape(this.owner.program, item), by);
    const own: CType = { key: "fn", source: this.owner.typeOf(expr), kind: "closure", native: "LumoClosure *", witness: "&lumo_w_pointer", fields: [], signature };
    const target = this.owner.types.lower(expected ?? own.source);
    const form = this.closureForm(expr, item, { own, signature, target });
    const value = (expr.environment ?? []).length === 0 && (expr.typeArguments ?? []).length === 0 ? this.staticFunction(form, own.source) : this.environmentClosure(expr, item, form);
    return represent(this.owner, value, target);
  }

  public direct(expr: Extract<Expr, { readonly kind: "call" }>): Callee {
    const item = this.owner.program.functions.get(expr.callee);
    if (item === undefined) {throw new Error(`internal error: no LIPIR function ${expr.callee}`);}
    const by = binding(item.typeParameters, expr.typeArguments);
    const fn: Fn = { kind: "fn", evidence: substitute(item.evidence.type, by), parameters: item.parameters.map(({ type }) => substitute(type, by)), result: substitute(item.result, by), aborts: item.aborts };
    return { code: functionName(item.name), self: "NULL", shape: instantiatedShape(functionShape(this.owner.program, item), by), fn, witnesses: expr.typeArguments.map((type) => witness(this.owner, type)) };
  }

  // A call of a function value runs its code on it; an operation's value fixes the cap's type parameters first.
  public indirect(expr: Extract<Expr, { readonly kind: "callRef" }>): Callee {
    const instance = instantiate(expand(this.owner.types.declared, this.owner.typeOf(expr.callee)), expr.typeArguments);
    const fn = instance === undefined ? undefined : expand(this.owner.types.declared, instance);
    if (fn?.kind !== "fn") {throw new Error("internal error: a call of no function");}
    const { value, owned } = this.emitting.expr(expr.callee);
    const kept = held(this.owner, value);
    const capType = expr.callee.kind === "slot" ? expand(this.owner.types.declared, this.owner.typeOf(expr.callee.record)) : undefined;
    const typeArguments = capType?.kind === "cap" ? [...capType.args, ...expr.typeArguments] : expr.typeArguments;
    const shape = instantiatedShape(shapeOf(kept.ctype), binding(shapeOf(kept.ctype).types, typeArguments));
    return { code: `((${prototypeOf(shape)})(${kept.expression})->code)`, self: `(${kept.expression})`, shape, fn, witnesses: typeArguments.map((type) => witness(this.owner, type)), ...owned && { release: kept } };
  }

  // A local cell whose Block has a constant length lives in the frame's memory.
  private frameCell(type: Type, made: { readonly layout: string; readonly value: CValue }): CValue {
    const payload = this.owner.types.payload(type);
    const memory = this.owner.frameMemory(made.layout);
    const name = this.owner.types.fresh("cell");
    this.owner.line(`LumoMu *${name} = lumo_roll_in(${memory}, sizeof ${memory}, ${witness(this.owner, payload.type.source)}, ${addressOf(made.value)});`);
    return { expression: name, type, ctype: this.owner.types.lower(type) };
  }

  // A token is taken only for a cell whose Block has the same constant length; otherwise it is freed.
  private token(reuse: Expr | undefined, layout: string | undefined): string {
    if (reuse?.kind !== "var") {return "NULL";}
    const name = localName(reuse.name);
    if (layout !== undefined && this.owner.tokenLayouts.get(reuse.name) === layout) {return `&${name}`;}
    this.owner.line(`lumo_release(${name});`, `${name} = NULL;`);
    return "NULL";
  }

  // The code of a function value and its form: code in the form the value is expected in, which runs on the environment
  // That holds the witnesses of the type arguments it fixes, or the function itself in its own form.
  private closureForm(expr: Of<"closure">, item: Readonly<LipirFunction>, forms: { readonly own: CType; readonly signature: CSignature; readonly target: CType }): Form {
    const typeArguments = expr.typeArguments ?? [];
    const boundCount = this.owner.program.bound.get(item.name) ?? 0;
    const bound = new Map(typeArguments.slice(0, boundCount).flatMap((type, index) => type.kind === "var" ? [[type.name, `((const LumoEnv *)self)->types[${index}]`] as const] : []));
    const { signature } = forms.target;
    if (signature === undefined || (typeArguments.length > 0 && (boundCount !== typeArguments.length || bound.size !== boundCount))) {return { code: functionName(item.name), ctype: forms.own };}
    return { code: codeIn(this.owner, functionName(item.name), { from: forms.signature, to: signature, bound }), ctype: forms.target };
  }

  // A function value that binds nothing is one static cell per code.
  private staticFunction(form: Readonly<Form>, type: Type): CValue {
    const { program } = this.owner;
    const known = staticClosures.get(program) ?? new Map<string, string>();
    staticClosures.set(program, known);
    const cell = known.get(form.code) ?? staticClosure(program, form.code);
    known.set(form.code, cell);
    return { expression: cell, type, ctype: form.ctype, constant: true };
  }

  private environmentClosure(expr: Of<"closure">, item: Readonly<LipirFunction>, form: Readonly<Form>): CValue {
    const typeArguments = expr.typeArguments ?? [];
    const by = binding(item.typeParameters, typeArguments);
    const binders = item.environment ?? [];
    const values = (expr.environment ?? []).map((value, index) => held(this.owner, this.owner.take(value, substitute(binders[index].type, by), true)));
    const types = typeArguments.slice(0, this.owner.program.bound.get(item.name) ?? 0).map((type) => witness(this.owner, type));
    const name = this.owner.types.fresh("closure");
    this.owner.line(`LumoClosure *${name} = (LumoClosure *)${this.environment(expr, values, types)};`, `${name}->code = (void (*)(void))${form.code};`);
    return { expression: name, type: this.owner.typeOf(expr), ctype: form.ctype };
  }

  // A function value's environment cell, from its Alloc or, when it is local and fixes no type arguments, in the frame.
  private environment(expr: Of<"closure">, values: readonly CValue[], types: readonly string[]): string {
    const [witnesses, addresses] = [array("const LumoWitness *", values.map((value) => witness(this.owner, value.type))), array("const void *", values.map((value) => addressOf(value)))];
    const layout = expr.local === true && types.length === 0 ? environmentLayout("sizeof(LumoClosure)", values.map(({ ctype }) => ctype)) : undefined;
    const memory = layout === undefined ? undefined : this.owner.frameMemory(layout);
    if (memory !== undefined) {return `lumo_environment_in(${memory}, sizeof ${memory}, sizeof(LumoClosure), ${values.length}, ${witnesses}, ${addresses}, 0, NULL)`;}
    return `lumo_environment(${this.allocator(expr.alloc)}, sizeof(LumoClosure), ${values.length}, ${witnesses}, ${addresses}, ${types.length}, ${array("const LumoWitness *", types)}, NULL)`;
  }

  // The `const LumoAllocator *` a cell is built from: NULL, the runtime's default, unless it names another Alloc.
  private allocator(alloc: Expr | undefined): string {
    if (alloc === undefined) {return "NULL";}
    const cap = held(this.owner, this.emitting.expr(alloc).value).expression;
    const name = this.owner.types.fresh("allocator");
    this.owner.line(`LumoAllocator ${name} = {${this.through()}, ${cap}, {${allocFree(this.owner.program)}, ${cap}}};`);
    return `(${cap} == &lumo_default_alloc ? NULL : &${name})`;
  }

  // The function the runtime calls for a cell's Block from a program's Alloc cap, which is its context.
  private through(): string {
    const { program } = this.owner;
    const known = throughs.get(program);
    if (known !== undefined) {return known;}
    const name = program.types.fresh("alloc_through");
    const { result } = shapeOf(operation(program, "Alloc", "allocate").type);
    const given = cellCall(program, ["Alloc", "allocate"], { cell: "alloc", args: "size, LUMO_CELL_ALIGN", read: "value" });
    define(program, "static struct lumo_cap_Alloc lumo_default_alloc;", `static bool ${name}(void *context, size_t size, LumoBlock *block) { struct lumo_cap_Alloc *alloc = context; ${result.native} given = ${given}; if (*(const int *)&given == ${caseTag(program, result, "Option.none")}) { return false; } *block = ${someBlock(result, "given")}; return true; }`);
    throughs.set(program, name);
    return name;
  }
}

export { CellBuilder };
export type { Callee };
