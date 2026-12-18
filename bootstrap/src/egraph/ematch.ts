// Ported from slotted-egraphs 0.0.36 (https://github.com/memoryleak47/slotted-egraphs/, Apache-2.0 OR MIT).
import type { AppliedId, Language } from "#src/egraph/language.ts";
import type { Pattern, Substitution, VariablePattern } from "#src/egraph/pattern.ts";
import { SlotMap, freshSlot } from "#src/egraph/slot.ts";
import type { EGraph } from "#src/egraph/egraph.ts";
import type { Slot } from "#src/egraph/slot.ts";
import { checkPatternArity } from "#src/egraph/pattern.ts";
import { weakShape } from "#src/egraph/language.ts";

interface PatternMatch {
  // The root and all variable bindings use the same pattern slot names.
  readonly root: AppliedId;
  readonly substitution: Substitution;
}

interface MatchState {
  readonly substitution: Substitution;
  readonly slots: Readonly<SlotMap>;
}

interface NodeHead {
  readonly key: string;
  readonly slots: readonly Slot[];
  readonly children: readonly AppliedId[];
}

interface CompiledNode {
  readonly kind: "node";
  readonly head: NodeHead;
  readonly children: readonly CompiledPattern[];
}

type CompiledPattern = VariablePattern | CompiledNode;

const placeholder: AppliedId = { id: 0, slots: new SlotMap() };

const nodeHead = <Node>(language: Language<Node>, node: Readonly<Node>): NodeHead => {
  const slots: Slot[] = [];
  const children: AppliedId[] = [];
  const stripped = language.visit(node, {
    slot: (slot) => {
      slots.push(slot);
      return slot;
    },
    child: (child) => {
      children.push(child);
      return placeholder;
    },
    bind: (slot, body) => {
      slots.push(slot);
      return body(slot);
    },
  });
  return { key: weakShape(language, stripped).key, slots, children };
};

const compile = <Node>(language: Language<Node>, pattern: Pattern<Node>): CompiledPattern => {
  if (pattern.kind === "variable") { return pattern; }
  checkPatternArity(language, pattern);
  const head = nodeHead(language, pattern.node);
  const children = pattern.children.map((child) => compile(language, child));
  return { kind: "node", head, children };
};

// Pattern names identify slots across the entire search pattern, including binders.
const matchSlots = (
  known: Readonly<SlotMap>,
  concrete: readonly Slot[],
  pattern: readonly Slot[],
): SlotMap | undefined => {
  const forward = new Map(known.entries());
  const used = new Set(known.values());
  const compatible = concrete.every((from, index) => {
    const to = pattern[index];
    if (forward.has(from)) { return forward.get(from) === to; }
    if (used.has(to)) { return false; }
    forward.set(from, to);
    used.add(to);
    return true;
  });
  return compatible ? new SlotMap(forward) : undefined;
};

class Matcher<Node> {
  readonly #graph: Readonly<EGraph<Node>>;

  public constructor(graph: Readonly<EGraph<Node>>) {
    this.#graph = graph;
  }

  #matchVariable(state: MatchState, name: string, applied: AppliedId): readonly MatchState[] {
    const bound = state.substitution.get(name);
    if (bound !== undefined) { return this.#graph.equivalent(bound, applied) ? [state] : []; }
    const resolved = this.#graph.findApplied(applied);
    const substitution = new Map([...state.substitution, [name, resolved]]);
    return [{ ...state, substitution }];
  }

  #matchChildren(patterns: readonly CompiledPattern[], children: readonly AppliedId[], state: MatchState): readonly MatchState[] {
    let states: readonly MatchState[] = [state];
    for (const [index, child] of children.entries()) {
      states = states.flatMap((previous) => this.at(patterns[index], previous, child));
      if (states.length === 0) { break; }
    }
    return states;
  }

  public at(pattern: CompiledPattern, state: MatchState, applied: AppliedId): readonly MatchState[] {
    if (pattern.kind === "variable") { return this.#matchVariable(state, pattern.name, applied); }
    return [...this.#graph.nodesApplied(applied)].flatMap((node) => {
      const head = nodeHead(this.#graph.language, node);
      if (head.key !== pattern.head.key) { return []; }
      const slots = matchSlots(state.slots, head.slots, pattern.head.slots);
      if (slots === undefined) { return []; }
      return this.#matchChildren(pattern.children, head.children, { ...state, slots });
    });
  }
}

const finishMatch = (root: AppliedId, state: MatchState): PatternMatch => {
  const names = new Map(state.slots.entries());
  // Unmentioned context slots keep their identity across variables without colliding with a RHS binder.
  const rename = (slot: Slot): Slot => {
    const known = names.get(slot);
    if (known !== undefined) { return known; }
    const fresh = freshSlot();
    names.set(slot, fresh);
    return fresh;
  };
  const renameApplied = ({ id, slots }: AppliedId): AppliedId => ({ id, slots: slots.mapValues(rename) });
  const substitution = new Map<string, AppliedId>();
  for (const [name, applied] of state.substitution) { substitution.set(name, renameApplied(applied)); }
  return { root: renameApplied(root), substitution };
};

// Matches rooted at every class, or at the classes only names.
const ematch = <Node>(graph: Readonly<EGraph<Node>>, pattern: Pattern<Node>, only?: Readonly<Pick<ReadonlySet<number>, "has">>): readonly PatternMatch[] => {
  const compiled = compile(graph.language, pattern);
  const matcher = new Matcher(graph);
  const initial = { substitution: new Map<string, AppliedId>(), slots: new SlotMap() };
  return [...graph.classApplications()].filter((root) => only?.has(root.id) ?? true).flatMap((root) => {
    const states = matcher.at(compiled, initial, root);
    return states.map((state) => finishMatch(root, state));
  });
};

export type { PatternMatch };
export { ematch };
