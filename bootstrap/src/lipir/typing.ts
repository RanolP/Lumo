import type { Expr, LipirFunction, Type } from "#src/lipir/syntax.ts";
import { alternatives, cellShape, isSubtype } from "#src/lipir/subtype.ts";
import { expand, instantiate, operation, substitute, unfold } from "#src/lipir/types.ts";
import type { Cases } from "#src/syntax.ts";
import type { Declared } from "#src/lipir/types.ts";
import { dispatch } from "#src/syntax.ts";
import { typeText } from "#src/lipir/type-text.ts";

// The type of a LIPIR expression (lipir.typ 검사): what each form gives, given the types of the variables in scope and
// The functions of the program. A form whose parts do not fit raises an internal compiler error through `fail`.

interface Typing {
  readonly declarations: Declared;
  readonly functions: Readonly<ReadonlyMap<string, LipirFunction>>;
  readonly variables: Readonly<ReadonlyMap<string, Type>>;
  readonly fail: (message: string) => never;
}

type Fn = Extract<Type, { readonly kind: "fn" }>;

// A function's type as a value: polymorphic over its type parameters.
const functionType = (item: Readonly<LipirFunction>): Type => {
  const body: Type = { kind: "fn", evidence: item.evidence.type, parameters: item.parameters.map(({ type }) => type), result: item.result, aborts: item.aborts };
  return item.typeParameters.length === 0 ? body : { kind: "forall", parameters: item.typeParameters, body };
};

const expectSubtype = (typing: Readonly<Typing>, { left, right, what }: { readonly left: Type; readonly right: Type; readonly what: string }): void => {
  if (!isSubtype(typing.declarations, left, right)) {typing.fail(`${what} has type ${typeText(left)}, expected ${typeText(right)}`);}
};

// The type of field `index` across the alternatives of a type that are records long enough to have it.
const recordItem = (typing: Readonly<Typing>, type: Type, index: number): Type => {
  const items = alternatives(typing.declarations, type).flatMap((alternative) => alternative.kind === "record" && alternative.items.length > index ? [alternative.items[index]] : []);
  if (items.length === 0) {return typing.fail(`${typeText(type)} has no field ${index}`);}
  return items.length === 1 ? items[0] : { kind: "union", items };
};

const cellBody = (typing: Readonly<Typing>, type: Type): Type => {
  const expanded = expand(typing.declarations, type);
  return expanded.kind === "cell" ? unfold(expanded) : typing.fail(`${typeText(type)} is no cell`);
};

// The function type a callee has at the type arguments of the call.
const calledType = (typing: Readonly<Typing>, type: Type, typeArguments: readonly Type[]): Fn => {
  const instance = instantiate(expand(typing.declarations, type), typeArguments);
  const expanded = instance === undefined ? undefined : expand(typing.declarations, instance);
  return expanded?.kind === "fn" ? expanded : typing.fail(`${typeText(type)} is not callable at ${typeArguments.length} type argument(s)`);
};

class ExprTyping {
  private readonly typing: Readonly<Typing>;

  private readonly cases: Cases<Expr, (inNew: boolean) => Type> = {
    var: (expr) => () => this.typing.variables.get(expr.name) ?? this.typing.fail(`${expr.name} is not in scope`),
    given: (expr) => () => expr.type,
    tag: (expr) => () => ({ kind: "tag", value: expr.value }),
    int: (expr) => () => ({ kind: "int", name: expr.type }),
    float: (expr) => () => ({ kind: "float", name: expr.type }),
    // Only a record a new builds may leave a field empty; the empty field fits any type until a fill writes it.
    record: (expr) => (inNew) => ({ kind: "record", items: expr.items.map((item) => item.kind === "empty" && inNew ? { kind: "never" } : this.of(item)) }),
    keyed: (expr) => () => ({ kind: "keyed", entries: expr.entries.map(({ key, value }) => ({ key, type: this.of(value) })) }),
    field: (expr) => () => recordItem(this.typing, this.of(expr.record), expr.index),
    slot: (expr) => () => this.slot(this.of(expr.record), expr.key),
    new: (expr) => () => {
      expectSubtype(this.typing, { left: dispatch(expr.value, this.cases)(true), right: cellBody(this.typing, expr.type), what: "a new cell's value" });
      if (expr.reuse !== undefined) {this.reused(this.of(expr.reuse), expr.type);}
      this.allocates(expr.alloc);
      return expr.type;
    },
    empty: () => () => this.typing.fail("an empty field outside a new"),
    load: (expr) => () => cellBody(this.typing, this.of(expr.cell)),
    unroll: (expr) => () => cellBody(this.typing, this.of(expr.cell)),
    hole: (expr) => () => {
      const held = cellBody(this.typing, this.of(expr.cell));
      expectSubtype(this.typing, { left: expr.type, right: recordItem(this.typing, held, expr.index), what: `hole ${expr.index}'s value` });
      return { kind: "hole", value: expr.type };
    },
    closure: (expr) => () => {
      this.allocates(expr.alloc);
      return this.closure(expr);
    },
    call: (expr) => () => this.called(this.function(expr.callee, functionType), expr),
    callRef: (expr) => () => this.called(this.of(expr.callee), expr),
  };

  public constructor(typing: Readonly<Typing>) {
    this.typing = typing;
  }

  public of(expr: Expr): Type {
    return dispatch(expr, this.cases)(false);
  }

  private function<Result>(name: string, use: (item: Readonly<LipirFunction>) => Result): Result {
    const item = this.typing.functions.get(name);
    return item === undefined ? this.typing.fail(`unknown function ${name}`) : use(item);
  }

  // A token builds a cell of the shape the cell it came from had.
  private reused(token: Type, built: Type): void {
    if (token.kind !== "token") {return this.typing.fail(`a new reuses ${typeText(token)}, which is no token`);}
    const shapes = [token.cell, built].map((type) => cellShape(this.typing.declarations, type));
    if (shapes[0] === undefined || shapes[0] !== shapes[1]) {this.typing.fail(`a token of ${typeText(token)} cannot build ${typeText(built)}`);}
  }

  // A cell is built from an Alloc cap.
  private allocates(alloc: Expr | undefined): void {
    const type = alloc === undefined ? undefined : expand(this.typing.declarations, this.of(alloc));
    if (type !== undefined && (type.kind !== "cap" || type.name !== "Alloc")) {this.typing.fail(`a cell is built from ${typeText(type)}, which is no Alloc`);}
  }

  private slot(record: Type, key: string): Type {
    const expanded = expand(this.typing.declarations, record);
    const found = expanded.kind === "cap" ? operation(this.typing.declarations, expanded, key) : undefined;
    const entry = expanded.kind === "keyed" ? expanded.entries.find((item) => item.key === key)?.type : found;
    return entry ?? this.typing.fail(`${typeText(record)} has no slot ${key}`);
  }

  // A closure at type arguments binds its function's environment at those arguments; one without them stays polymorphic
  // And binds no environment.
  private closure(expr: Extract<Expr, { readonly kind: "closure" }>): Type {
    return this.function(expr.code, (item) => {
      if ((item.environment?.length ?? 0) !== (expr.environment?.length ?? 0)) {this.typing.fail(`closure of ${expr.code} binds the wrong environment`);}
      return this.applied(expr, item, expr.typeArguments ?? []);
    });
  }

  // A closure fixes its function's first type parameters, those of the function that made it, and stays polymorphic
  // Over the rest; its environment comes from its maker, so it mentions only the fixed ones.
  private applied(expr: Extract<Expr, { readonly kind: "closure" }>, item: Readonly<LipirFunction>, typeArguments: readonly Type[]): Type {
    if (typeArguments.length > item.typeParameters.length) {this.typing.fail(`closure of ${expr.code} takes at most ${item.typeParameters.length} type argument(s)`);}
    const by = new Map<string, Type>(typeArguments.map((type, index) => [item.typeParameters[index], type]));
    const environment = item.environment ?? [];
    for (const [index, value] of (expr.environment ?? []).entries()) {expectSubtype(this.typing, { left: this.of(value), right: substitute(environment[index].type, by), what: `${expr.code}'s environment ${index}` });}
    return substitute(functionType({ ...item, typeParameters: item.typeParameters.slice(typeArguments.length) }), by);
  }

  private called(callee: Type, expr: Extract<Expr, { readonly kind: "call" | "callRef" }>): Type {
    const shape = calledType(this.typing, callee, expr.typeArguments);
    if (shape.parameters.length !== expr.arguments.length) {this.typing.fail(`a call passes ${expr.arguments.length} argument(s) to ${typeText(shape)}`);}
    expectSubtype(this.typing, { left: this.of(expr.evidence), right: shape.evidence, what: "a call's evidence" });
    for (const name of expr.owed ?? []) {if (!this.typing.variables.has(name)) {this.typing.fail(`a call owes ${name}, which is not in scope`);}}
    for (const [index, argument] of expr.arguments.entries()) {expectSubtype(this.typing, { left: this.of(argument), right: shape.parameters[index], what: `a call's argument ${index}` });}
    return shape.result;
  }
}

/**
 * The type of an expression.
 * @param {Expr} expr The expression.
 * @param {Typing} typing The program's declarations and functions, the variables in scope and how to fail.
 * @returns {Type} Its type.
 */
const typeOf = (expr: Expr, typing: Readonly<Typing>): Type => new ExprTyping(typing).of(expr);

export { expectSubtype, typeOf };
export type { Typing };
