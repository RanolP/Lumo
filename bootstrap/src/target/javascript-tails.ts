import type { LipirFunction, Program, Stmt } from "#src/lipir/syntax.ts";
import { stmtParts } from "#src/lipir/names.ts";

// How JavaScript, which has no general tail calls, runs LIPIR's in constant stack (lipir.typ 꼬리 호출). Functions that
// Tail-call each other at fixed types merge into one function that loops over a switch. A polymorphic tail call or a
// Tail call through a function value returns a bounce that the nearest caller running bounces calls next.

// A group of functions merged into one: its members in order, and the JavaScript names of its loop and operand tuple.
interface Group { readonly members: readonly string[]; readonly name: string; readonly label: string; readonly operands: string }

interface TailPlan {
  // The group each merged function belongs to.
  readonly groups: Readonly<ReadonlyMap<string, Group>>;
  // Whether any tail call can return a bounce.
  readonly bouncing: boolean;
  readonly bouncesDirect: (caller: string, callee: string) => boolean;
  // The functions a direct call may get a bounce from.
  readonly mayBounce: Readonly<ReadonlySet<string>>;
}

type TailCall = Extract<Stmt, { readonly kind: "tailcall" }>["value"];

const tailCalls = (stmts: readonly Stmt[]): readonly TailCall[] => stmts.flatMap((stmt) => [...stmt.kind === "tailcall" ? [stmt.value] : [], ...stmtParts(stmt).blocks.flatMap((block) => tailCalls(block))]);

type Edges = Readonly<ReadonlyMap<string, readonly string[]>>;

// The functions a function reaches through direct tail calls.
const reachable = (edges: Edges, from: string): ReadonlySet<string> => {
  const seen = new Set<string>();
  const pending = [...edges.get(from) ?? []];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (!seen.has(next)) {
      seen.add(next);
      pending.push(...edges.get(next) ?? []);
    }
  }
  return seen;
};

// The groups of functions that tail-call each other: each function that reaches itself, with every function it reaches
// That reaches it back. Programs have few direct tail calls, so comparing reachable sets is cheap enough.
const components = (edges: Edges): readonly (readonly string[])[] => {
  const reach = new Map([...edges.keys()].map((node) => [node, reachable(edges, node)] as const));
  const looping = [...edges.keys()].filter((node) => reach.get(node)?.has(node) === true);
  const found = new Map<string, readonly string[]>();
  for (const node of looping) {
    const members = looping.filter((other) => reach.get(node)?.has(other) === true && reach.get(other)?.has(node) === true);
    found.set(members[0], members);
  }
  return [...found.values()];
};

// A group bounces when one of its members tail-calls a function value, or tail-calls a function outside the group that
// Bounces; a direct call to any member runs the group.
const bouncers = (functions: readonly LipirFunction[], unitOf: (name: string) => string, bouncesDirect: TailPlan["bouncesDirect"]): ReadonlySet<string> => {
  const bounces = (item: Readonly<LipirFunction>, units: Readonly<ReadonlySet<string>>): boolean => tailCalls(item.body).some((call) => call.kind === "callRef" || bouncesDirect(item.name, call.callee) || (unitOf(call.callee) !== unitOf(item.name) && units.has(unitOf(call.callee))));
  const grow = (units: Readonly<ReadonlySet<string>>): ReadonlySet<string> => {
    const next = new Set([...units, ...functions.filter((item) => bounces(item, units)).map((item) => unitOf(item.name))]);
    return next.size === units.size ? units : grow(next);
  };
  const units = grow(new Set());
  return new Set(functions.flatMap(({ name }) => units.has(unitOf(name)) ? [name] : []));
};

/**
 * Plans how a program's tail calls run on JavaScript.
 * @param {Program} program The LIPIR program.
 * @returns {TailPlan} The merged groups and the functions whose calls may return a bounce.
 */
const planTails = (program: Readonly<Program>): TailPlan => {
  const polymorphic = new Set(program.functions.filter(({ typeParameters }) => typeParameters.length > 0).map(({ name }) => name));
  const bouncesDirect = (caller: string, callee: string): boolean => polymorphic.has(caller) || polymorphic.has(callee);
  const direct = new Map(program.functions.map((item) => [item.name, tailCalls(item.body).flatMap((call) => call.kind === "call" && !bouncesDirect(item.name, call.callee) ? [call.callee] : [])] as const));
  const groups = new Map<string, Group>();
  for (const [position, members] of components(direct).entries()) {
    const group = { members, name: `$ltir_group_${position}`, label: `$ltir_group_loop_${position}`, operands: `$ltir_group_arguments_${position}` };
    for (const member of members) {groups.set(member, group);}
  }
  const mayBounce = bouncers(program.functions, (name) => groups.get(name)?.name ?? name, bouncesDirect);
  return { groups, bouncing: mayBounce.size > 0, bouncesDirect, mayBounce };
};

export { planTails };
export type { Group, TailPlan };
