import { SlotMap, freshSlot } from "#src/egraph/slot.ts";
import type { Slot } from "#src/egraph/slot.ts";

interface AppliedId {
  readonly id: number;
  readonly slots: Readonly<SlotMap>;
}

interface NodeVisitor {
  readonly slot: (slot: Slot) => Slot;
  readonly child: (child: AppliedId) => AppliedId;
  readonly bind: <Body>(slot: Slot, body: (renamed: Slot) => Body) => Body;
}

// Visit fields in a fixed order for each kind. A bind callback visits only its scoped fields.
// Keep input nodes immutable. Use dataKey to distinguish every non-slot, non-child field within a kind.
interface Language<Node> {
  readonly kind: (node: Readonly<Node>) => string;
  readonly dataKey?: (node: Readonly<Node>) => string;
  readonly visit: (node: Readonly<Node>, visitor: NodeVisitor) => Node;
}

interface RecExpr<Node> {
  readonly node: Readonly<Node>;
  readonly children: readonly RecExpr<Node>[];
}

interface Shape<Node> {
  readonly key: string;
  readonly node: Readonly<Node>;
  readonly slots: Readonly<SlotMap>;
}

const mapChildren = <Node>(language: Language<Node>, node: Readonly<Node>, child: NodeVisitor["child"]): Node => language.visit(node, {
  slot: (slot) => slot,
  child,
  bind: (slot, body) => body(slot),
});

const childrenOf = <Node>(language: Language<Node>, node: Readonly<Node>): readonly AppliedId[] => {
  const children: AppliedId[] = [];
  mapChildren(language, node, (child) => {
    children.push(child);
    return child;
  });
  return children;
};

interface SlotScope<Name extends Slot> {
  readonly get: (slot: Slot) => Name | undefined;
  readonly bind: <Body>(from: Slot, to: Name, body: (renamed: Slot) => Body) => Body;
}

const slotScope = <Name extends Slot>(): SlotScope<Name> => {
  const bindings = new Map<Slot, Name>();
  return {
    get: (slot: Slot): Name | undefined => bindings.get(slot),
    bind: <Body>(from: Slot, to: Name, body: (renamed: Slot) => Body): Body => {
      const previous = bindings.get(from);
      bindings.set(from, to);
      try {
        return body(to);
      } finally {
        if (previous === undefined) { bindings.delete(from); }
        else { bindings.set(from, previous); }
      }
    },
  };
};

type ShapeToken = readonly ["slot" | "bind", string] | readonly ["child", number, readonly Slot[]] | readonly ["end"];

// Child maps arrive in their class's parameter order.
// Rename values in order of occurrence and give each binder a distinct scope.
const weakShape = <Node>(language: Language<Node>, node: Readonly<Node>): Shape<Node> => {
  const bound = slotScope<string>();
  const free = new Map<Slot, string>();
  const tokens: ShapeToken[] = [];
  let next = 0;
  const canonical = (): string => {
    const name = String(next);
    next += 1;
    return name;
  };
  const rename = (slot: Slot): string => {
    const mapped = bound.get(slot) ?? free.get(slot);
    if (mapped !== undefined) { return mapped; }
    const name = canonical();
    free.set(slot, name);
    return name;
  };
  const shaped = language.visit(node, {
    slot: (slot) => {
      const name = rename(slot);
      tokens.push(["slot", name]);
      return name;
    },
    child: ({ id, slots }) => {
      const mapped = slots.mapValues((slot) => rename(slot));
      tokens.push(["child", id, [...mapped.values()]]);
      return { id, slots: mapped };
    },
    bind: (slot, body) => {
      const name = canonical();
      tokens.push(["bind", name]);
      const result = bound.bind(slot, name, body);
      tokens.push(["end"]);
      return result;
    },
  });
  const key = JSON.stringify([language.kind(node), language.dataKey?.(node), tokens]);
  return { key, node: shaped, slots: new SlotMap(free).inverse() };
};

// Refresh private slots and give each absent free slot a fresh name shared by all its occurrences.
const applySlots = <Node>(language: Language<Node>, node: Readonly<Node>, slots: Readonly<SlotMap>): Node => {
  const bound = slotScope<Slot>();
  const redundant = new Map<Slot, Slot>();
  const rename = (slot: Slot): Slot => {
    const mapped = bound.get(slot) ?? slots.get(slot) ?? redundant.get(slot);
    if (mapped !== undefined) { return mapped; }
    const name = freshSlot();
    redundant.set(slot, name);
    return name;
  };
  return language.visit(node, {
    slot: rename,
    child: ({ id, slots: childSlots }) => ({ id, slots: childSlots.mapValues((slot) => rename(slot)) }),
    bind: (slot, body) => bound.bind(slot, freshSlot(), body),
  });
};

export type { AppliedId, Language, NodeVisitor, RecExpr, Shape };
export { applySlots, childrenOf, mapChildren, weakShape };
