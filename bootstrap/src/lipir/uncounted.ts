import type { LipirFunction, Program, Type } from "#src/lipir/syntax.ts";
import { calleesOf, operationReads } from "#src/lipir/reads.ts";
import { declared, expand } from "#src/lipir/types.ts";
import type { Context } from "#src/lipir/read-calls.ts";
import type { Declared } from "#src/lipir/types.ts";
import { exprsIn } from "#src/lipir/names.ts";
import { plain } from "#src/lipir/counts.ts";
import { settle } from "#src/lipir/read-only.ts";
import { straighten } from "#src/lipir/straighten.ts";
import { tailLoops } from "#src/lipir/tail-calls.ts";

// Values that are only read (lipir.typ 읽기만 하는 값). A function that only reads a parameter gives the same value back, so
// Its caller keeps the reference and the function counts none. A dup before such a call and the drop after it then have
// Nothing between them that needs a second reference, and both go.

type Functions = Readonly<ReadonlyMap<string, LipirFunction>>;

// The kinds of value a function may only read: what is counted, except caps and evidence, which only a place that keeps
// Them counts, and function values, which a call runs.
const uncountedKinds: ReadonlySet<Type["kind"]> = new Set(["cap", "keyed", "boundary", "hole", "token", "fn", "forall"]);

// The parameters that may only be read, by function. A host or a function value calls a function the one way its type
// Says, so those keep theirs, to drop; where a drop does nothing, a function that only reads is the same either way.
const candidates = (program: Readonly<Program>, declarations: Readonly<Declared>, drops: boolean): Map<string, Set<number>> => {
  const fixed = new Set([...drops ? program.exports.values() : [], ...program.functions.flatMap(({ body }) => exprsIn(body)).flatMap((expr) => expr.kind === "closure" ? [expr.code] : [])]);
  const eligible = program.functions.filter((item) => !fixed.has(item.name) && (!drops || item.typeParameters.length === 0) && item.environment === undefined);
  return new Map(eligible.map(({ name, parameters }) => [name, new Set(parameters.flatMap(({ type, borrowed }, at) => borrowed === true || uncountedKinds.has(expand(declarations, type).kind) || plain(declarations, type) ? [] : [at]))]));
};

const callersOf = (functions: Functions): ReadonlyMap<string, readonly string[]> => {
  const callers = new Map<string, string[]>();
  for (const { name, body } of functions.values()) {
    for (const callee of calleesOf(body)) {callers.set(callee, [...callers.get(callee) ?? [], name]);}
  }
  return callers;
};

// Every parameter is first taken to be only read; the ones a function does more with are given up, and it and its callers
// Are settled again, until the rest hold for each other.
const settleAll = (context: Readonly<Context>, functions: Functions, reads: Readonly<ReadonlyMap<string, Readonly<Set<number>>>>): Functions => {
  const callers = callersOf(functions);
  const [settled, pending] = [new Map<string, LipirFunction>(), new Set(functions.values())];
  for (const item of pending) {
    pending.delete(item);
    const made = settle(context, item);
    settled.set(item.name, made.item);
    const lost = made.more.flatMap(([callee, at]) => reads.get(callee)?.delete(at) === true ? [[callee], callers.get(callee) ?? []] : []);
    for (const name of lost.flat()) {pending.add(functions.get(name) ?? item);}
  }
  return settled;
};

/**
 * A program that counts no reference only to read a value.
 * @param {Program} program The linked program.
 * @param {object} target What its target does.
 * @param {boolean} target.drops Whether a drop does something there.
 * @returns {Program} The program.
 */
export const leaveUncounted = (program: Readonly<Program>, { drops }: { readonly drops: boolean }): Program => {
  const declarations = declared(program);
  const functions = new Map(program.functions.map((item) => [item.name, straighten(declarations, item)]));
  const reads = candidates(program, declarations, drops);
  const settled = settleAll({ declarations, functions, reads: new Map([...reads, ...program.caps.flatMap((cap) => operationReads(cap))]), loops: tailLoops(program.functions) }, functions, reads);
  return { ...program, functions: [...settled.values()] };
};
