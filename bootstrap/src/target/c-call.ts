import type { CSignature, CType } from "#src/target/c-types.ts";
import type { Emitted, Emitting, Statements } from "#src/target/c-emitting.ts";
import type { Expr, Type } from "#src/lipir/syntax.ts";
import { addressOf, dropValue, generic, held, storage } from "#src/target/c-values.ts";
import { convert, represent } from "#src/target/c-convert.ts";
import { handedOver, prototypeOf } from "#src/target/c-operands.ts";
import type { CValue } from "#src/target/c-values.ts";
import type { Cases } from "#src/syntax.ts";
import { CellBuilder } from "#src/target/c-cell.ts";
import { ValueBuilder } from "#src/target/c-build.ts";
import { calleeOf } from "#src/target/c-callee.ts";
import { dispatch } from "#src/syntax.ts";
import { resultC } from "#src/target/c-types.ts";

// LIPIR expressions as C (lipir.typ 백엔드 C): each gives a value and whether the code owns it or only borrows it.

// A call's value, and the boundary it aborted to when the call may abort.
interface Called { readonly value: CValue; readonly aborted?: string }

type CallExpr = Extract<Expr, { readonly kind: "call" | "callRef" }>;

// A call ready to make: its C callee and the operands, and what it returns.
interface Prepared {
  readonly code: string;
  readonly self: string;
  readonly shape: CSignature;
  readonly result: Type;
  readonly operands: readonly string[];
  readonly release?: CValue;
  readonly local: boolean;
}

const callText = (prepared: Readonly<Prepared>, output?: string): string => `${prepared.code}(${[prepared.self, ...prepared.operands.slice(0, 1 + prepared.shape.types.length), ...output === undefined ? [] : [output], ...prepared.operands.slice(1 + prepared.shape.types.length)].join(", ")})`;

class CallEmitter {
  private readonly owner: Readonly<Statements>;
  private readonly emitting: Emitting;
  private readonly values: ValueBuilder;
  private readonly cells: CellBuilder;

  private readonly exprCases: Cases<Expr, (expected?: Type) => Emitted> = {
    var: (expr) => () => {
      const found = this.owner.lookup(expr.name);
      return { value: found.value, owned: !found.borrowed };
    },
    given: (expr) => () => {
      const cap = this.owner.program.given(expr.key);
      if (cap === undefined) {throw new Error(`internal error: the platform gives no ${expr.key}`);}
      return { value: { expression: `(${cap})`, type: expr.type, ctype: this.owner.types.lower(expr.type), constant: true }, owned: true };
    },
    tag: (expr) => () => ({ value: { expression: String(this.owner.types.tag(expr.value)), type: expr, ctype: this.owner.types.lower(expr) }, owned: true }),
    int: (expr) => () => ({ value: this.values.number(expr), owned: true }),
    float: (expr) => () => ({ value: this.values.number(expr), owned: true }),
    record: (expr) => (expected) => ({ value: this.values.record(expr, expected), owned: true }),
    keyed: (expr) => (expected) => ({ value: this.values.keyed(expr, expected), owned: true }),
    field: (expr) => () => this.values.field(expr),
    slot: (expr) => () => ({ value: this.values.slot(expr), owned: false }),
    new: (expr) => () => ({ value: this.cells.built(expr), owned: true }),
    empty: () => () => {throw new Error("internal error: an empty field outside a new");},
    load: (expr) => () => ({ value: this.cells.payloadOf(this.expr(expr.cell).value), owned: false }),
    unroll: (expr) => () => ({ value: this.cells.unroll(expr), owned: true }),
    hole: (expr) => () => ({ value: this.cells.hole(expr), owned: true }),
    closure: (expr) => (expected) => ({ value: this.cells.closure(expr, this.owner.types.lower(expected ?? this.owner.typeOf(expr))), owned: true }),
    call: (expr) => () => ({ value: this.finish(expr, this.prepare(expr)), owned: true }),
    callRef: (expr) => () => ({ value: this.finish(expr, this.prepare(expr)), owned: true }),
  };

  public constructor(owner: Readonly<Statements>) {
    this.owner = owner;
    this.emitting = { owner, expr: (expr, expected): Emitted => this.expr(expr, expected), closure: (expr, target): CValue => this.cells.closure(expr, target) };
    this.values = new ValueBuilder(this.emitting);
    this.cells = new CellBuilder(this.emitting);
  }

  public convert(value: Readonly<CValue>, type: Type): CValue {
    return convert(this.owner, value, type);
  }

  public expr(expr: Expr, expected?: Type): Emitted {
    return dispatch(expr, this.exprCases)(expected);
  }

  // A tail call runs in this frame's place when its callee takes the same C operands and nothing it is handed lives in
  // This frame; otherwise it returns the value of an ordinary call.
  public tail(expr: CallExpr): CValue | undefined {
    const prepared = this.prepare(expr, true);
    const eligible = !prepared.local && prepared.release === undefined && (expr.owed ?? []).length === 0 && this.owner.catches.length === 0 && prototypeOf(prepared.shape) === prototypeOf(this.owner.shape) && prepared.shape.parameters.every((type) => !generic(type));
    if (!eligible) {return this.finish(expr, prepared);}
    this.owner.exit();
    this.owner.line(`LUMO_MUSTTAIL return ${callText(prepared, generic(prepared.shape.result) ? "output" : undefined)};`);
    return undefined;
  }

  // The callee, its form, evidence, witnesses and operands.
  private prepare(expr: CallExpr, tail = false): Prepared {
    const head = calleeOf(this.emitting, expr);
    const { witnesses } = head;
    const evidence = this.evidence(expr.evidence, head.shape.evidence, tail);
    const operands = expr.arguments.flatMap((argument, index) => {
      const type = head.fn.parameters[index];
      const value = expr.read?.includes(index) === true ? this.convert(this.expr(argument, type).value, type) : this.owner.take(argument, type, false);
      return handedOver(this.owner, represent(this.owner, generic(head.shape.parameters[index]) ? held(this.owner, value) : value, head.shape.parameters[index]), head.shape.parameters[index]);
    });
    const local = evidence.local || witnesses.some((text) => text.includes("lumo_witness_"));
    return { code: head.code, self: head.self, shape: head.shape, result: head.fn.result, operands: [evidence.expression, ...witnesses, ...operands], ...head.release && { release: head.release }, local };
  }

  // The evidence record a callee is handed, in the layout its C form reads: none when it reads none, the record this
  // Function got when the call hands that on unchanged, and otherwise a record in this frame.
  private evidence(expr: Expr, target: Readonly<CType>, tail: boolean): { readonly expression: string; readonly local: boolean } {
    if (target.fields.length === 0) {return { expression: "NULL", local: false };}
    if (this.handsOn(expr, target)) {return { expression: "evidence", local: false };}
    if (expr.kind === "var" && this.owner.lookup(expr.name).value.ctype.key === target.key) {return { expression: this.owner.lookup(expr.name).value.expression, local: expr.name !== this.owner.item.evidence.name };}
    return { expression: this.evidenceRecord(expr, target), local: tail };
  }

  // Whether the evidence is a record of the slots of the record this function got, in its layout.
  private handsOn(expr: Expr, target: Readonly<CType>): boolean {
    const own = this.owner.item.evidence.name;
    return expr.kind === "keyed" && target.key === this.owner.types.lower(this.owner.item.evidence.type).key && expr.entries.length === target.fields.length && expr.entries.every(({ key, value }) => value.kind === "var" && this.owner.slotAliases.get(value.name) === `${own}.${key}`);
  }

  private evidenceRecord(expr: Expr, target: Readonly<CType>): string {
    const name = this.owner.types.fresh("evidence");
    this.owner.line(`${target.native?.replace(/\s*\*$/u, "")} ${name} = {0};`);
    const source = expr.kind === "keyed" ? undefined : held(this.owner, this.expr(expr).value);
    for (const field of target.fields) {
      const entry = expr.kind === "keyed" ? expr.entries.find(({ key }) => key === field.key)?.value : undefined;
      const value = entry === undefined ? `(${source?.expression ?? "NULL"})->${source?.ctype.fields.find(({ key }) => key === field.key)?.name ?? ""}` : convert(this.owner, this.expr(entry, field.type.source).value, field.type.source).expression;
      this.owner.line(`${name}.${field.name} = ${value};`);
    }
    return `(&${name})`;
  }

  private finish(expr: CallExpr, prepared: Readonly<Prepared>): CValue {
    const { value, aborted } = this.result(prepared);
    if (prepared.release !== undefined) {dropValue(this.owner, prepared.release);}
    if (expr.aborts && aborted !== undefined) {this.checkAbort(expr.owed ?? [], aborted);}
    return represent(this.owner, value, this.owner.types.lower(prepared.result));
  }

  // The call, and the value it returns or writes to the bytes it is handed, with the boundary it aborted to when it may abort.
  private result(prepared: Readonly<Prepared>): Called {
    return generic(prepared.shape.result) ? this.written(prepared) : this.returned(prepared);
  }

  // A generic result is written to bytes the caller hands over; an aborting form returns the boundary, or NULL.
  private written(prepared: Readonly<Prepared>): Called {
    const out = storage(this.owner, prepared.result, "result");
    if (!prepared.shape.aborts) {
      this.owner.line(`${callText(prepared, addressOf(out))};`);
      return { value: out };
    }
    const aborted = this.owner.types.fresh("aborted");
    this.owner.line(`const LumoBoundary *${aborted} = ${callText(prepared, addressOf(out))};`);
    return { value: out, aborted };
  }

  // A native result is returned; an aborting form returns it with the boundary, or NULL, in its LumoReturn_ struct.
  private returned(prepared: Readonly<Prepared>): Called {
    const name = this.owner.types.fresh("result");
    const value = { expression: name, type: prepared.result, ctype: prepared.shape.result };
    if (!prepared.shape.aborts) {
      this.owner.line(`${prepared.shape.result.native} ${name} = ${callText(prepared)};`);
      return { value };
    }
    const returned = this.owner.types.fresh("returned");
    this.owner.line(`${resultC(prepared.shape)} ${returned} = ${callText(prepared)};`, `${prepared.shape.result.native} ${name} = ${returned}.value;`);
    return { value, aborted: `${returned}.aborted` };
  }

  // After a call that may abort: when it did, the values the call owed are dropped and the abort goes on to its boundary.
  private checkAbort(owed: readonly string[], aborted: string): void {
    this.owner.line(`if (${aborted} != NULL) {`);
    this.owner.dropOwed(owed);
    this.owner.propagate(aborted);
    this.owner.line("}");
  }
}

export { CallEmitter };
