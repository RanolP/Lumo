import type { CProgram, CapSlot } from "#src/target/c-program.ts";
import type { CSignature, CType } from "#src/target/c-types.ts";
import type { Expr, Type } from "#src/lipir/syntax.ts";
import { binding, instantiatedShape } from "#src/target/c-represent.ts";
import { expand, instantiate, substitute } from "#src/lipir/types.ts";
import { functionName, functionShape, operation } from "#src/target/c-program.ts";
import { held, witness } from "#src/target/c-values.ts";
import type { CValue } from "#src/target/c-values.ts";
import type { Emitting } from "#src/target/c-emitting.ts";
import { givenOperation } from "#src/lipir/given.ts";
import { prototypeOf } from "#src/target/c-operands.ts";
import { shapeOf } from "#src/target/c-types.ts";

// What a LIPIR call runs as C (lipir.typ 백엔드 C): a function the program names, an operation of the platform's, which is
// One too, or the code of a function value.

type Direct = Extract<Expr, { readonly kind: "call" }>;
type Indirect = Extract<Expr, { readonly kind: "callRef" }>;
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

const direct = ({ owner }: Readonly<Emitting>, expr: Direct): Callee => {
  const item = owner.program.functions.get(expr.callee);
  if (item === undefined) {throw new Error(`internal error: no LIPIR function ${expr.callee}`);}
  const by = binding(item.typeParameters, expr.typeArguments);
  const fn: Fn = { kind: "fn", evidence: substitute(item.evidence.type, by), parameters: item.parameters.map(({ type }) => substitute(type, by)), result: substitute(item.result, by), aborts: item.aborts };
  return { code: functionName(item.name), self: "NULL", shape: instantiatedShape(functionShape(owner.program, item), by), fn, witnesses: expr.typeArguments.map((type) => witness(owner, type)) };
};

// The type arguments a slot's function value takes: the cap's, then the operation's own.
const slotArguments = ({ owner }: Readonly<Emitting>, expr: Indirect): readonly Type[] => {
  const cap = expr.callee.kind === "slot" ? expand(owner.types.declared, owner.typeOf(expr.callee.record)) : undefined;
  return cap?.kind === "cap" ? [...cap.args, ...expr.typeArguments] : expr.typeArguments;
};

// The C function and the static function value of an operation of a cap the platform gives, and its type.
const platformSlot = (program: Readonly<CProgram>, expr: Indirect): { readonly slot: CapSlot; readonly type: CType } | undefined => {
  const performed = givenOperation(expr);
  if (performed?.cap.type.kind !== "cap") {return undefined;}
  const info = operation(program, performed.cap.type.name, performed.operation);
  const slot = program.slotsOf(program.given(performed.cap.key) ?? "").find((each) => each.slot === info.slot);
  return slot === undefined ? undefined : { slot, type: info.type };
};

// An operation of a cap the platform gives is a C function the program names (lipir.typ 정적 연결).
const platformOperation = (emitting: Readonly<Emitting>, expr: Indirect, fn: Fn): Callee | undefined => {
  const { owner } = emitting;
  const found = platformSlot(owner.program, expr);
  const code = expr.read === undefined ? found?.slot.code : found?.slot.reading;
  if (found === undefined || code === undefined) {return undefined;}
  const [types, shape] = [slotArguments(emitting, expr), shapeOf(found.type)];
  return { code, self: found.slot.value, shape: instantiatedShape(shape, binding(shape.types, types)), fn, witnesses: types.map((type) => witness(owner, type)) };
};

// A call of a function value runs its code on it; an operation's value fixes the cap's type parameters first.
const functionValue = (emitting: Readonly<Emitting>, expr: Indirect, fn: Fn): Callee => {
  const { owner } = emitting;
  if (expr.read !== undefined) {throw new Error("internal error: a function value gives up what a call says it reads");}
  const { value, owned } = emitting.expr(expr.callee);
  const kept = held(owner, value);
  const types = slotArguments(emitting, expr);
  const shape = instantiatedShape(shapeOf(kept.ctype), binding(shapeOf(kept.ctype).types, types));
  return { code: `((${prototypeOf(shape)})(${kept.expression})->code)`, self: `(${kept.expression})`, shape, fn, witnesses: types.map((type) => witness(owner, type)), ...owned && { release: kept } };
};

/**
 * The C callee of a call.
 * @param {Emitting} emitting The function being emitted.
 * @param {Direct | Indirect} expr The call.
 * @returns {Callee} What it runs.
 */
const calleeOf = (emitting: Readonly<Emitting>, expr: Direct | Indirect): Callee => {
  if (expr.kind === "call") {return direct(emitting, expr);}
  const { owner } = emitting;
  const instance = instantiate(expand(owner.types.declared, owner.typeOf(expr.callee)), expr.typeArguments);
  const fn = instance === undefined ? undefined : expand(owner.types.declared, instance);
  if (fn?.kind !== "fn") {throw new Error("internal error: a call of no function");}
  return platformOperation(emitting, expr, fn) ?? functionValue(emitting, expr, fn);
};

export { calleeOf };
