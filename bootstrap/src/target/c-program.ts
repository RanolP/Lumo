import type { CSignature, CType, CTypeTable } from "#src/target/c-types.ts";
import { CTypes, cIdentifier, resultC, shapeOf } from "#src/target/c-types.ts";
import type { Expr, LipirFunction, Program, Stmt } from "#src/lipir/syntax.ts";
import { definition, passed, prototypeOf, prototypeParameters } from "#src/target/c-operands.ts";
import { exprChildren, stmtParts } from "#src/lipir/names.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { alternatives } from "#src/lipir/subtype.ts";
import { declared } from "#src/lipir/types.ts";
import { variantPath } from "#src/types/variant-tags.ts";

// What every part of the C backend shares: the program's C types and definitions, its LIPIR functions, and how many of
// Each lifted function's type parameters its closures bind, which it reads from its environment instead of taking.

interface CProgram {
  readonly types: CTypeTable;
  readonly lipir: Program;
  readonly aliases: Aliases;
  readonly functions: Readonly<ReadonlyMap<string, LipirFunction>>;
  readonly bound: Readonly<ReadonlyMap<string, number>>;
  // The module whose main the program starts at; LTIR written by hand has none.
  readonly root: string | undefined;
  readonly define: (...lines: readonly string[]) => void;
  // Static function values, defined after every C function they may point to.
  readonly defineClosure: (line: string) => void;
  // The slots of each static cap cell, by the cell's C value.
  readonly addCell: (cell: string, slots: readonly CapSlot[]) => void;
  readonly slotsOf: (cell: string) => readonly CapSlot[];
  // The C value of each cap the platform gives the program, by its evidence key.
  readonly give: (key: string, cap: string) => void;
  readonly given: (key: string) => string | undefined;
}

// A slot of a static cap cell: the function value it holds, and the C function that value runs.
// `reading` is the function that does the same but leaves its caller the operands it only reads.
interface CapSlot { readonly slot: string; readonly code: string; readonly value: string; readonly reading?: string }

interface OperationInfo { readonly slot: string; readonly type: CType }

const define = (program: Readonly<CProgram>, ...lines: readonly string[]): void => {
  program.define(...lines);
};
// Defines the C function `code` of form `shape`, whose body reads its parameters as `arg_` variables.
const defineFunction = (program: Readonly<CProgram>, shape: Readonly<CSignature>, { code, body }: { readonly code: string; readonly body: string }): void => {
  program.define(definition(shape, code, body));
};

// An operation's slot in its cap and the function value type the slot holds, at the cap's own parameters.
const operation = (program: Readonly<CProgram>, capability: string, tag: string): OperationInfo => {
  const found = program.types.cap(capability).fields.find((field) => field.key === tag);
  if (found === undefined) {throw new Error(`internal error: core declares no ${capability}.${tag}`);}
  return { slot: found.name, type: found.type };
};

const hasCap = (program: Readonly<CProgram>, name: string): boolean => program.lipir.caps.some((cap) => cap.name === name);

// A static function value whose code is a C function.
const staticClosure = (program: Readonly<CProgram>, code: string): string => {
  const name = program.types.fresh("static_closure");
  program.types.emitDeclaration(`static LumoClosure ${name};`);
  program.defineClosure(`static LumoClosure ${name} = {.env = {.header = {0}}, .code = (void (*)(void))${code}};`);
  return `(&${name})`;
};

const capSlot = (program: Readonly<CProgram>, slot: string, code: string): CapSlot => ({ slot, code, value: staticClosure(program, code) });

// A static cell of a cap the runtime provides, as a C value.
const capCell = (program: Readonly<CProgram>, capability: string, { name, slots }: { readonly name: string; readonly slots: readonly CapSlot[] }): string => {
  define(program, `static struct lumo_cap_${cIdentifier(capability)} ${name} = {.env = {.header = {0}}, ${slots.map(({ slot, value }) => `.${slot} = ${value}`).join(", ")}};`);
  program.addCell(`&${name}`, slots);
  return `&${name}`;
};

// A call of an operation of `capability` through the cap cell `cell`, which takes no evidence: its witnesses,
// Then its operands, a struct or a union among them as a C variable.
// An operation's form may abort, so the call gives the result with the boundary it aborted to: `value` reads the one and
// `aborted` the other.
const cellCall = (program: Readonly<CProgram>, [capability, tag]: readonly [string, string], { cell, args, read }: { readonly cell: string; readonly args: readonly string[]; readonly read: "value" | "aborted" }): string => {
  const info = operation(program, capability, tag);
  const slot = `(${cell})->${info.slot}`;
  const shape = shapeOf(info.type);
  // A slot whose cap cannot abort returns its value alone.
  if (!shape.aborts && read === "aborted") {throw new Error(`internal error: ${capability}.${tag} cannot abort`);}
  const call = `((${prototypeOf(shape)})${slot}->code)(${[slot, "NULL", ...args.slice(0, shape.types.length), ...args.slice(shape.types.length).flatMap((arg, index) => passed(shape.parameters[index], arg))].join(", ")})`;
  return shape.aborts ? `${call}.${read}` : call;
};

// The evidence record an operation is handed, read through a cap's slot in it.
const evidenceField = (shape: Readonly<CSignature>, capability: string): string => {
  const field = shape.evidence.fields.find((item) => item.type.key === `cap ${capability}`);
  return field === undefined ? "NULL" : `((${shape.evidence.native})evidence)->${field.name}`;
};

// The discriminant of the case of a sum whose variant's path ends with `suffix`.
const caseTag = (program: Readonly<CProgram>, type: CType, suffix: string): number => {
  const tags = type.fields.length > 0 ? type.fields.map((field) => field.tag ?? "") : alternatives(program.types.declared, type.source).flatMap((item) => item.kind === "tag" ? [item.value] : []);
  const tag = tags.find((value) => variantPath(value).endsWith(suffix));
  if (tag === undefined) {throw new Error(`internal error: ${type.key} has no ${suffix} case`);}
  return program.types.tag(tag);
};

// The field of a sum whose variant's path ends with `suffix`.
const memberOf = (type: CType, suffix: string): CType["fields"][number] | undefined => type.fields.find((member) => variantPath(member.tag ?? "").endsWith(suffix));

// The C expression that reads the Block out of an Option[Block] known to be some.
const someBlock = (type: CType, value: string): string => {
  const some = memberOf(type, "Option.some");
  return `${value}.${some?.name ?? ""}.${some?.type.fields.at(1)?.name ?? ""}`;
};

const exprsOf = (body: readonly Stmt[]): readonly Expr[] => body.flatMap((stmt) => {
  const { exprs, blocks } = stmtParts(stmt);
  return [...exprs, ...blocks.flatMap((inner) => exprsOf(inner))];
});
const nested = (expr: Expr): readonly Expr[] => [expr, ...exprChildren(expr).flatMap((child) => nested(child))];

// How many type parameters each function's closures bind: the type arguments of the closures that name it.
const boundTypes = (functions: readonly LipirFunction[]): ReadonlyMap<string, number> => {
  const bound = new Map<string, number>();
  for (const expr of functions.flatMap((item) => exprsOf(item.body)).flatMap((each) => nested(each))) {
    if (expr.kind === "closure" && (expr.typeArguments?.length ?? 0) > 0) {bound.set(expr.code, Math.max(bound.get(expr.code) ?? 0, expr.typeArguments?.length ?? 0));}
  }
  return bound;
};

// The platform's caps as the target makes them.
const platform = (): Pick<CProgram, "addCell" | "slotsOf" | "give" | "given"> => {
  const [cells, caps] = [new Map<string, readonly CapSlot[]>(), new Map<string, string>()];
  return {
    addCell: (cell, slots): void => {cells.set(cell, slots);}, slotsOf: (cell): readonly CapSlot[] => cells.get(cell) ?? [],
    give: (key, cap): void => {caps.set(key, cap);}, given: (key): string | undefined => caps.get(key),
  };
};

// The program and where its definitions and static function values go.
const prepare = (lipir: Program, checked: TypedProgram, { pointerWidth, root }: { readonly pointerWidth: PointerWidth; readonly root: string | undefined }): readonly [CProgram, readonly string[], readonly string[]] => {
  const aliases = new Map(checked.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? [[declaration.name, { parameters: declaration.parameters, body: declaration.body }] as const] : []));
  const [definitions, closures]: readonly [string[], string[]] = [[], []];
  const program = { types: new CTypes(declared(lipir), pointerWidth), lipir, aliases, functions: new Map(lipir.functions.map((item) => [item.name, item])), bound: boundTypes(lipir.functions), root, ...platform(), define: (...lines: readonly string[]): void => {definitions.push(...lines);}, defineClosure: (line: string): void => {closures.push(line);} };
  return [program, definitions, closures];
};

const functionName = (name: string): string => `lumo_fn_${cIdentifier(name)}`;
const localName = (name: string): string => `v_${cIdentifier(name)}`;

// Whether a function may abort: it is `fn!`, or its body aborts or makes a call that may. A function that is not `fn!`
// May still perform an operation whose clause aborts, and its `call!` passes that abort on.
const statementsOf = (body: readonly Stmt[]): readonly Stmt[] => body.flatMap((stmt) => [stmt, ...stmtParts(stmt).blocks.flatMap((inner) => statementsOf(inner))]);
const abortingCall = (expr: Expr): boolean => (expr.kind === "call" || expr.kind === "callRef") && expr.aborts;
const aborting = new WeakMap<Readonly<LipirFunction>, boolean>();
const mayAbort = (item: Readonly<LipirFunction>): boolean => {
  const known = aborting.get(item);
  if (known !== undefined) {return known;}
  const found = item.aborts || statementsOf(item.body).some((stmt) => stmt.kind === "abort") || exprsOf(item.body).some((expr) => nested(expr).some((each) => abortingCall(each)));
  aborting.set(item, found);
  return found;
};

// A function's C form: its evidence, the type parameters its closures do not bind, its parameters and its result, and
// Whether it may abort.
const functionShape = (program: Readonly<CProgram>, item: Readonly<LipirFunction>): CSignature => program.types.returning({
  evidence: program.types.lower(item.evidence.type),
  types: item.typeParameters.slice(program.bound.get(item.name) ?? 0),
  parameters: item.parameters.map(({ type }) => program.types.lower(type)),
  result: program.types.lower(item.result),
  aborts: mayAbort(item),
});

const prototype = (program: Readonly<CProgram>, item: Readonly<LipirFunction>): string => {
  const shape = functionShape(program, item);
  return `static ${resultC(shape)} ${functionName(item.name)}(${prototypeParameters(shape).join(", ")})`;
};

export { capCell, capSlot, caseTag, memberOf, cellCall, define, defineFunction, evidenceField, functionName, functionShape, hasCap, localName, operation, prepare, prototype, someBlock, staticClosure };
export type { CProgram, CapSlot, OperationInfo };
