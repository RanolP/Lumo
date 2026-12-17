// LMIR lets a join body use the values bound around its with; LTIR takes a join's values only as its parameters
// (ltir.typ, join). Before ownership is managed, each such value becomes a parameter of the join, and every jump to it
// Passes the value, so the join owns what it takes like any parameter (lmir.typ, join).
import type { Comput, Parameter, Type, Value, WithEntry, WithJoin } from "#src/syntax.ts";
import { mapComputChildren, mapValueChildren, renameFreeValue } from "#src/scope/traverse.ts";
import type { Mapper } from "#src/scope/traverse.ts";
import { fail } from "#src/diagnostic.ts";
import { freeNames } from "#src/lowering/dup-drop.ts";
import { joinsOf } from "#src/with-entries.ts";

type With = Extract<Comput, { readonly kind: "with" }>;
type Captures = Readonly<ReadonlyMap<string, readonly string[]>>;
interface Lifting {
  readonly globals: Readonly<ReadonlySet<string>>;
  // The locals bound around the with, the only names its joins can capture.
  readonly bound: Readonly<ReadonlySet<string>>;
  readonly fresh: () => string;
  // Whether a type is a computation's, which is no linear value and stays captured.
  readonly computation: (type: Type) => boolean;
}

// The type the checker gave a name at one of its uses.
const typed = (value: Value): value is Value & { readonly type: Type } => "type" in value;
const typeOf = (node: Comput, name: string): Type | undefined => {
  const found: Type[] = [];
  const mapper: Mapper = {
    value: ({ node: value }): Value => {
      if (value.kind === "name" && value.name === name && typed(value)) { found.push(value.type); }
      return mapValueChildren(value, mapper);
    },
    comput: ({ node: child }): Comput => mapComputChildren(child, mapper),
  };
  mapper.comput({ slot: "body", sort: "computation", node, binds: { values: [], capabilities: [], joins: [] } });
  return found.at(0);
};

// The jumps a body makes to the block's joins, by join name; a nested with that rebinds a name hides it.
const jumpedTo = (body: Comput, names: Readonly<ReadonlySet<string>>): Set<string> => {
  const found = new Set<string>();
  const mapper = (visible: Readonly<ReadonlySet<string>>): Mapper => ({
    value: ({ node }): Value => mapValueChildren(node, mapper(visible)),
    comput: ({ node, binds }): Comput => {
      const inner = new Set([...visible].filter((name) => !binds.joins.some((binder) => binder.name === name)));
      if (node.kind === "jump" && inner.has(node.name)) { found.add(node.name); }
      return mapComputChildren(node, mapper(inner));
    },
  });
  mapper(names).comput({ slot: "body", sort: "computation", node: body, binds: { values: [], capabilities: [], joins: [] } });
  return found;
};

// What each join captures: the values bound around the block its body uses, and those of each join it jumps to,
// Since that jump passes them.
const ownCaptures = (join: WithJoin, lifting: Lifting): Set<string> => {
  const parameters = new Set(join.parameters.map(({ name }) => name));
  return new Set([...freeNames(join.joinBody, lifting.globals, parameters)].filter((name) => lifting.bound.has(name)));
};

// One round of adding to each join the captures of the joins it jumps to; whether any set grew.
const spread = (own: Readonly<ReadonlyMap<string, Set<string>>>, targets: Readonly<ReadonlyMap<string, ReadonlySet<string>>>): boolean => {
  let changed = false;
  for (const [name, captured] of own) {
    const before = captured.size;
    for (const target of targets.get(name) ?? []) { for (const value of own.get(target) ?? []) { captured.add(value); } }
    changed ||= captured.size !== before;
  }
  return changed;
};

const capturesOf = (joins: readonly WithJoin[], lifting: Lifting): Captures => {
  const names = new Set(joins.map(({ name }) => name));
  const own = new Map(joins.map((join): [string, Set<string>] => [join.name, ownCaptures(join, lifting)]));
  const targets = new Map(joins.map((join): [string, Set<string>] => [join.name, jumpedTo(join.joinBody, names)]));
  let growing = true;
  while (growing) { growing = spread(own, targets); }
  return new Map([...own].map(([name, captured]: readonly [string, Readonly<ReadonlySet<string>>]): [string, string[]] => [name, [...captured].toSorted()]));
};

// Each jump to a join of the block passes the values the join captures, as they are named where the jump is.
const passCaptures = (body: Comput, captures: Captures): Comput => {
  const mapper = (visible: Captures): Mapper => ({
    value: ({ node }): Value => mapValueChildren(node, mapper(visible)),
    comput: ({ node, binds }): Comput => {
      const inner = new Map([...visible].filter(([name]: readonly [string, readonly string[]]) => !binds.joins.some((binder) => binder.name === name)));
      const extra = node.kind === "jump" ? inner.get(node.name) : undefined;
      const passed = node.kind === "jump" && extra !== undefined && extra.length > 0 ? { ...node, arguments: [...node.arguments, ...extra.map((name): Value => ({ kind: "name", loc: node.loc, name }))] } : node;
      return mapComputChildren(passed, mapper(inner));
    },
  });
  return mapper(captures).comput({ slot: "body", sort: "computation", node: body, binds: { values: [], capabilities: [], joins: [] } });
};

// The values a join captures that are linear, with the type each holds where the block uses it.
const linearCaptures = (block: With, captured: readonly string[], lifting: Lifting): readonly (readonly [string, Type])[] =>
  captured.flatMap((name): (readonly [string, Type])[] => {
    const type = joinsOf(block.entries).map((join) => typeOf(join.joinBody, name)).find((each) => each !== undefined) ?? fail(block.loc, `internal error: the type of captured value '${name}' is unknown`);
    return lifting.computation(type) ? [] : [[name, type]];
  });

// A join whose captured values are its parameters: each is renamed in its body to a fresh parameter.
const liftedJoin = (join: WithJoin, captured: readonly (readonly [string, Type])[], lifting: Lifting): WithJoin => {
  const renamed = captured.map(([name, type]): readonly [string, Parameter] => [name, { loc: join.loc, name: lifting.fresh(), type }]);
  let { joinBody } = join;
  for (const [name, parameter] of renamed) { joinBody = renameFreeValue(joinBody, name, parameter.name); }
  return { ...join, parameters: [...join.parameters, ...renamed.map(([, parameter]) => parameter)], joinBody };
};

/**
 * Makes the values a block's joins capture their parameters, passed at every jump to them.
 * @param {With} block A with block of the declaration being lowered, before its ownership is managed.
 * @param {Lifting} lifting The declaration's globals, the locals bound around the block, the fresh-name supply, and the test for computation types.
 * @returns {With} The block with no join capturing a value.
 */
export const liftJoinCaptures = (block: With, lifting: Lifting): With => {
  const joins = joinsOf(block.entries);
  if (joins.length === 0) { return block; }
  const all = capturesOf(joins, lifting);
  const captures: Captures = new Map([...all].map(([name, captured]: readonly [string, readonly string[]]): [string, string[]] => [name, linearCaptures(block, captured, lifting).map(([value]) => value)]));
  if ([...captures.values()].every((captured) => captured.length === 0)) { return block; }
  const passed = (node: Comput): Comput => passCaptures(node, captures);
  const entries = block.entries.map((entry): WithEntry => {
    if (entry.kind === "handlerEntry") { return { ...entry, handler: passed(entry.handler) }; }
    const captured = linearCaptures(block, captures.get(entry.name) ?? [], lifting);
    return liftedJoin({ ...entry, joinBody: passed(entry.joinBody) }, captured, lifting);
  });
  return { ...block, entries, body: passed(block.body) };
};

// Lowering takes ownership management through here, beside the lifting it runs first.
export { freeNames, manage, orderCopies } from "#src/lowering/dup-drop.ts";
