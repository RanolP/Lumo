import type { CField, CType } from "#src/target/c-types.ts";
import type { Emitted, Emitting } from "#src/target/c-emitting.ts";
import type { Expr, Type } from "#src/lipir/syntax.ts";
import { addressOf, dupValue, fieldOf, generic, held, storage, witness } from "#src/target/c-values.ts";
import { convert, represent } from "#src/target/c-convert.ts";
import type { CValue } from "#src/target/c-values.ts";
import { cIdentifier } from "#src/target/c-types.ts";
import { checkTargetLiteral } from "#src/types/integers.ts";
import { expand } from "#src/lipir/types.ts";
import { integerLiteral } from "#src/target/c-literal.ts";
import { ownerFree } from "#src/target/c-text.ts";

// LIPIR values built in place as C (lipir.typ 백엔드 C): integers, records, keyed records and caps, and the parts of
// Records and keyed records read.

type Of<Kind extends Expr["kind"]> = Extract<Expr, { readonly kind: Kind }>;
type CapType = Extract<Type, { readonly kind: "cap" }>;
interface Slot { readonly field: CField; readonly value: CValue }

class ValueBuilder {
  private readonly emitting: Emitting;

  public constructor(emitting: Readonly<Emitting>) {
    this.emitting = emitting;
  }

  private get owner(): Emitting["owner"] {
    return this.emitting.owner;
  }

  public integer(expr: Of<"int">): CValue {
    const type: Type = { kind: "int", name: expr.type };
    checkTargetLiteral(BigInt(expr.value), expr.type, this.owner.types.pointerWidth);
    const ctype = this.owner.types.lower(type);
    return { expression: `((${ctype.native})${integerLiteral(expr.value)})`, type, ctype };
  }

  public record(expr: Of<"record">, expected: Type | undefined): CValue {
    const type = this.recordType(expr, expected);
    if (expr.items.length === 0) {return { expression: "((LumoUnit){0})", type, ctype: this.owner.types.lower(type) };}
    const result = storage(this.owner, type, "record");
    const items = type.kind === "record" ? type.items : [];
    const values = expr.items.flatMap((item, index) => item.kind === "empty" ? [] : [this.store(item, { result, index, type: items[index] })]);
    this.ownAlloc(values);
    return result;
  }

  public keyed(expr: Of<"keyed">, expected: Type | undefined): CValue {
    const target = expand(this.owner.types.declared, expected ?? this.owner.typeOf(expr));
    if (target.kind === "cap") {return this.cap(expr, target);}
    const ctype = this.owner.types.lower(target);
    const name = this.owner.types.fresh("keyed");
    this.owner.line(`${ctype.native?.replace(/\s*\*$/u, "")} ${name} = {0};`);
    for (const field of ctype.fields) {this.keyedField(name, field, expr.entries.find(({ key }) => key === field.key)?.value);}
    return { expression: `(&${name})`, type: target, ctype };
  }

  public field(expr: Of<"field">): Emitted {
    const { value, owned } = this.emitting.expr(expr.record);
    const type = expand(this.owner.types.declared, value.type);
    if (type.kind !== "record") {throw new Error(`internal error: a field of ${value.ctype.key}`);}
    const found = fieldOf(this.owner, held(this.owner, value), { index: expr.index });
    return { value: { ...found, type: type.items[expr.index] }, owned: owned && expr.record.kind !== "var" };
  }

  public slot(expr: Of<"slot">): CValue {
    const record = held(this.owner, this.emitting.expr(expr.record).value);
    const field = record.ctype.fields.find(({ key }) => key === expr.key);
    if (field === undefined) {throw new Error(`internal error: ${record.ctype.key} has no slot ${expr.key}`);}
    return { expression: `(${record.expression})->${field.name}`, type: this.owner.typeOf(expr), ctype: field.type };
  }

  // The record a record expression builds: of the type the place it goes to expects when that is a record of as many
  // Fields, or the case of the sum it expects whose tag it starts with.
  private recordType(expr: Of<"record">, expected: Type | undefined): Type {
    const { declared } = this.owner.types;
    const target = expected === undefined ? undefined : expand(declared, expected);
    if (target?.kind === "record" && target.items.length === expr.items.length) {return target;}
    const first = expr.items.at(0);
    if (target?.kind === "union" && first?.kind === "tag") {
      const found = target.items.map((item) => expand(declared, item)).find((item) => {
        const head = item.kind === "record" && item.items.length === expr.items.length ? item.items.at(0) : undefined;
        return head?.kind === "tag" && head.value === first.value;
      });
      if (found !== undefined) {return found;}
    }
    return { kind: "record", items: expr.items.map((item) => item.kind === "empty" ? { kind: "never" } : this.owner.typeOf(item)) };
  }

  // Field `index` of the record `result`, of type `type`, holds the value of `item`.
  private store(item: Expr, at: { readonly result: CValue; readonly index: number; readonly type: Type }): CValue {
    const value = this.owner.take(item, at.type, true);
    const target = fieldOf(this.owner, at.result, { index: at.index });
    if (generic(target.ctype)) {this.owner.line(`memcpy(${target.expression}, ${addressOf(held(this.owner, value))}, (${witness(this.owner, at.type)})->size);`);}
    else {this.owner.line(`${target.expression} = ${generic(value.ctype) ? `*(${target.ctype.native} *)${value.expression}` : value.expression};`);}
    return value;
  }

  // A record that holds an Alloc cap and an Owner cap built together makes that Owner the Alloc's: the cells its Alloc
  // Builds record it. An Alloc with no Owner beside it, as an arena, frees no cell's Block.
  private ownAlloc(values: readonly CValue[]): void {
    const [alloc, owner] = ["Alloc", "Owner"].map((name) => values.find((value) => value.ctype.key === `cap ${name}` && value.constant !== true));
    if (alloc === undefined || owner === undefined) {return;}
    this.owner.line(`(${alloc.expression})->owner = (LumoOwner){${ownerFree(this.owner.program)}, ${owner.expression}};`);
  }

  private keyedField(name: string, field: Readonly<CField>, entry: Expr | undefined): void {
    if (entry === undefined) {return;}
    const value = convert(this.owner, this.emitting.expr(entry, field.type.source).value, field.type.source);
    this.owner.line(`${name}.${field.name} = ${value.expression};`);
  }

  // A cap built from a record of its operations holds each as the function value form its slot takes.
  private cap(expr: Of<"keyed">, target: CapType): CValue {
    const ctype = this.owner.types.cap(target.name);
    const slots = ctype.fields.map((field) => this.capSlot(expr, target, field));
    const struct = `struct lumo_cap_${cIdentifier(target.name)}`;
    if (slots.every(({ value }) => value.constant === true)) {return this.staticCap(struct, slots, { type: target, ctype });}
    const name = this.capCell(struct, target.name, expr.local === true);
    this.owner.line(...slots.map(({ field, value }) => `${name}->${field.name} = ${value.expression};`));
    return { expression: name, type: target, ctype };
  }

  private capSlot(expr: Of<"keyed">, target: CapType, field: Readonly<CField>): Slot {
    const entry = expr.entries.find(({ key }) => key === field.key);
    if (entry === undefined) {throw new Error(`internal error: a ${target.name} without ${field.key ?? ""}`);}
    const { value, owned } = this.emitting.expr(entry.value, field.type.source);
    return { field, value: represent(this.owner, owned ? value : dupValue(this.owner, value, true), field.type) };
  }

  // A cap whose slots are all static is static too.
  private staticCap(struct: string, slots: readonly Slot[], of: { readonly type: CapType; readonly ctype: CType }): CValue {
    const name = this.owner.types.fresh("cap");
    this.owner.define(`static ${struct} ${name} = {.env = {.header = {0}}, ${slots.map(({ field, value }) => `.${field.name} = ${value.expression}`).join(", ")}};`);
    return { expression: `(&${name})`, type: of.type, ctype: of.ctype, constant: true };
  }

  // A cap cell, in the frame or allocated; its last release releases its slots.
  private capCell(struct: string, capability: string, local: boolean): string {
    const name = this.owner.types.fresh("cap");
    const dispose = `lumo_dispose_cap_${cIdentifier(capability)}`;
    if (!local) {
      this.owner.line(`${struct} *${name} = lumo_allocate(sizeof *${name}, ${dispose});`);
      return name;
    }
    const cell = this.owner.frameCap(struct);
    this.owner.line(`memset(&${cell}, 0, sizeof ${cell});`, `${cell}.env.header = (LumoHeader){LUMO_REFERENCE_ONE, ${dispose}, {NULL, NULL}, sizeof ${cell}};`, `${struct} *${name} = &${cell};`);
    return name;
  }
}

export { ValueBuilder };
