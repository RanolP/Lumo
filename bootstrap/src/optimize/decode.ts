import type { CapabilityArgument, CapabilityInstance, Cases, Comput, Loc, Value, WithEntry } from "#src/syntax.ts";
import type { OptNode, Part, Term } from "#src/optimize/language.ts";
import type { RecExpr, Slot } from "#src/egraph/egraph.ts";
import { allocatorName, isAllocator } from "#src/effects/demand.ts";
import { capabilityArgumentsOf, implicitInside } from "#src/optimize/decode-capabilities.ts";
import { dispatch, isValue } from "#src/syntax.ts";
import { nameId, writtenId } from "#src/effects/variables.ts";
import { nowhere, patternCaptures, renamePattern } from "#src/optimize/language.ts";
import { unlabeled } from "#src/optimize/type-labels.ts";

// The global names a binder must not take. The decoder only asks about names, so a caller can see which it asked about.
type Reserved = Readonly<Pick<ReadonlySet<string>, "has">>;

// Decoding reads a chosen node's parts in order: the variables its slots stand for, its binders' names and its
// Children. A value, a join and a capability variable an identifier names are names without type arguments; an unnamed
// Effect's variable is its instance.
interface Decoded {
  readonly references: readonly CapabilityInstance[];
  // Which references are variables a left-out slot takes, as the encoder's scope.implicit.
  readonly implicit: readonly boolean[];
  readonly binders: readonly string[];
  // The variables the binders bind and those the type parts name, which the node's type labels stand for.
  readonly bound: readonly CapabilityInstance[];
  readonly types: readonly CapabilityInstance[];
  readonly children: readonly Term[];
  // Which of the node's optional references are present, as the encoder recorded them.
  readonly slotted: readonly boolean[];
  readonly node: Readonly<OptNode>;
}

// A cell's Alloc is the variable the name Alloc is where the cell is built; LMIR writes no other.
const withoutAllocator = (decoded: Decoded): Decoded => {
  if (decoded.node.allocates !== true) { return decoded; }
  const allocator = decoded.references.at(0);
  if (allocator === undefined || !isAllocator(allocator)) { throw new Error(`internal error: an optimized cell is built from ${allocator?.capability ?? "nothing"}, not ${allocatorName}`); }
  return { ...decoded, references: decoded.references.slice(1), implicit: decoded.implicit.slice(1) };
};

// The name a value, a join or an identifier capability variable decodes to.
const identifier = (variable: CapabilityInstance | undefined): string | undefined => {
  if (variable?.args !== undefined) { throw new Error(`internal error: the optimized LMIR names the cap-name variable ${variable.capability}[…] where it writes an identifier`); }
  return variable?.capability;
};

const valueAt = (children: readonly Term[], index: number): Value => {
  const child = children.at(index);
  if (child === undefined || !isValue(child)) { throw new Error("internal error: an optimized LMIR value is missing"); }
  return child;
};

const computAt = (children: readonly Term[], index: number): Comput => {
  const child = children.at(index);
  if (child === undefined || isValue(child)) { throw new Error("internal error: an optimized LMIR computation is missing"); }
  return child;
};

const valuesFrom = (children: readonly Term[], start: number): readonly Value[] => children.slice(start).map((_child, index) => valueAt(children, start + index));

// Slotted capability arguments take the next references in order; the others keep their written capability.
const capabilityArgumentsFrom = (written: readonly CapabilityArgument[], slotted: readonly boolean[], references: readonly CapabilityInstance[]): readonly CapabilityArgument[] => {
  let next = 0;
  return written.map((argument, index) => {
    if (slotted.at(index) !== true) { return argument; }
    const reference = references.at(next);
    next += 1;
    return reference === undefined || writtenId(reference) === writtenId(argument.variable) ? argument : { ...argument, variable: { ...reference, loc: argument.loc } };
  });
};

const assembleWith = (source: Extract<Comput, { readonly kind: "with" }>, { binders, children }: Decoded): Comput => {
  let next = 0;
  const take = (fallback: string): string => {
    const name = binders.at(next) ?? fallback;
    next += 1;
    return name;
  };
  const outer = source.entries.map((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => take(binding.name)) : [take(entry.name)]);
  const entries = source.entries.map((entry, index): WithEntry => {
    const names = outer.at(index) ?? [];
    if (entry.kind === "handlerEntry") { return { ...entry, bindings: entry.bindings.map((binding, position) => ({ ...binding, name: names.at(position) ?? binding.name })), handler: computAt(children, index) }; }
    return { ...entry, name: names.at(0) ?? entry.name, parameters: entry.parameters.map((parameter) => ({ ...parameter, name: take(parameter.name) })), joinBody: computAt(children, index) };
  });
  return { ...source, entries, body: computAt(children, source.entries.length) };
};

const assemblePerform = (source: Extract<Comput, { readonly kind: "perform" }>, decoded: Decoded): Comput => {
  const { references, children, node } = decoded;
  const { caps, performed } = node;
  const variable = references.at(0);
  if (caps !== undefined && performed !== undefined && variable !== undefined) {
    const written = { capability: variable.capability, args: variable.args };
    const handed = capabilityArgumentsOf(caps, { references: references.slice(1), implicit: decoded.implicit.slice(1) });
    return { ...source, ...written, capabilityArguments: handed.length === 0 && source.capabilityArguments === undefined ? undefined : handed, arguments: valuesFrom(children, 0) };
  }
  // A perform the encoder could not follow keeps what it writes.
  return { ...source, arguments: valuesFrom(children, 0) };
};

const assembleCall = (source: Extract<Comput, { readonly kind: "call" }>, { references, implicit, children, slotted, node }: Decoded): Comput => {
  if (node.caps !== undefined) {
    const handed = capabilityArgumentsOf(node.caps, { references, implicit });
    if (source.callee.kind === "name") { return { ...source, capabilityArguments: handed, arguments: valuesFrom(children, 0) }; }
    return { ...source, capabilityArguments: handed, callee: computAt(children, 0), arguments: valuesFrom(children, 1) };
  }
  const capabilityArguments = capabilityArgumentsFrom(source.capabilityArguments, slotted, references);
  if (source.callee.kind !== "name") { return { ...source, capabilityArguments, callee: computAt(children, 0), arguments: valuesFrom(children, 1) }; }
  const local = slotted.at(source.capabilityArguments.length) === true ? identifier(references.at(-1)) : undefined;
  return { ...source, callee: local === undefined ? source.callee : { ...source.callee, name: local }, capabilityArguments, arguments: valuesFrom(children, 0) };
};

// Filled effects take the references in order, the others the binders before the parameters'. An unnamed effect
// Filled from a variable its instance does not name is written with that variable's name, which fills it.
const assembleFunction = (source: Extract<Comput, { readonly kind: "function" }>, { references, binders, children, slotted }: Decoded): Comput => {
  const fresh = binders.slice(0, slotted.filter((filled) => !filled).length);
  const effects = source.effects.map((effect, index) => {
    const filled = slotted.at(index) === true;
    const position = slotted.slice(0, index).filter((other) => other === filled).length;
    if (!filled) { return effect.name === undefined ? effect : { ...effect, name: fresh.at(position) ?? effect.name }; }
    const variable = references.at(position);
    return variable === undefined || (effect.name === undefined && writtenId(variable) === writtenId(effect)) ? effect : { ...effect, name: identifier(variable) };
  });
  const parameters = source.parameters.map((parameter, index) => ({ ...parameter, name: binders.at(fresh.length + index) ?? parameter.name }));
  return { ...source, effects, parameters, body: computAt(children, 0) };
};

const assembleMatch = (source: Extract<Comput, { readonly kind: "match" }>, { binders, children }: Decoded): Comput => {
  let next = 0;
  const cases = source.cases.map((matchCase, index) => {
    const count = patternCaptures(matchCase.pattern).length;
    const pattern = renamePattern(matchCase.pattern, binders.slice(next, next + count));
    next += count;
    return { ...matchCase, pattern, body: computAt(children, index + 1) };
  });
  return { ...source, value: valueAt(children, 0), cases };
};

const assembleHandler = (source: Extract<Comput, { readonly kind: "handler" }>, { children }: Decoded): Comput => {
  let index = 0;
  const take = (): Comput => {
    index += 1;
    return computAt(children, index - 1);
  };
  return { ...source, capabilities: source.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: take() })) })) };
};

const noDupDrop = (): never => { throw new Error("internal error: LMIR has no dup or drop"); };

type Assemble = (decoded: Decoded) => Term;

const assembling: Cases<Term, Assemble> = {
  name: (source) => ({ references }) => ({ ...source, name: identifier(references.at(0)) ?? source.name }),
  tag: (source) => () => source,
  tuple: (source) => ({ children }) => ({ ...source, items: valuesFrom(children, 0) }),
  thunk: (source) => ({ children }) => ({ ...source, body: computAt(children, 0) }),
  roll: (source) => ({ children }) => ({ ...source, value: valueAt(children, 0) }),
  unroll: (source) => ({ children }) => ({ ...source, value: valueAt(children, 0) }),
  assertValue: (source) => ({ children }) => ({ ...source, value: valueAt(children, 0) }),
  force: (source) => ({ children }) => ({ ...source, value: valueAt(children, 0) }),
  return: (source) => ({ children }) => ({ ...source, value: valueAt(children, 0) }),
  abort: (source) => ({ children }) => ({ ...source, value: valueAt(children, 0) }),
  assertComput: (source) => ({ children }) => ({ ...source, value: computAt(children, 0) }),
  call: (source) => (decoded) => assembleCall(source, decoded),
  bundleAccess: (source) => ({ children }) => ({ ...source, bundle: computAt(children, 0) }),
  bundle: (source) => ({ children }) => ({ ...source, entries: source.entries.map((entry, index) => ({ ...entry, value: computAt(children, index) })) }),
  function: (source) => (decoded) => assembleFunction(source, decoded),
  perform: (source) => (decoded) => assemblePerform(source, decoded),
  let: (source) => ({ binders, children }) => ({ ...source, name: binders.at(0) ?? source.name, value: computAt(children, 0), body: computAt(children, 1) }),
  match: (source) => (decoded) => assembleMatch(source, decoded),
  jump: (source) => ({ references, children }) => ({ ...source, name: identifier(references.at(0)) ?? source.name, arguments: valuesFrom(children, 0) }),
  handler: (source) => (decoded) => assembleHandler(source, decoded),
  with: (source) => (decoded) => assembleWith(source, decoded),
  dup: noDupDrop,
  drop: noDupDrop,
};

type Parsed = Omit<Decoded, "slotted" | "node">;

interface Position {
  readonly binders: number;
  readonly children: number;
}

const unparsed: Parsed = { references: [], implicit: [], binders: [], bound: [], types: [], children: [] };

const joined = (left: Parsed, right: Parsed): Parsed => ({ references: [...left.references, ...right.references], implicit: [...left.implicit, ...right.implicit], binders: [...left.binders, ...right.binders], bound: [...left.bound, ...right.bound], types: [...left.types, ...right.types], children: [...left.children, ...right.children] });

class Decoder {
  readonly #variables = new Map<Slot, CapabilityInstance>();
  // How many bound slots each variable has, by its number, and those slots, innermost last, so a reference to a shadowed
  // One is caught.
  readonly #used = new Map<number, number>();
  readonly #bound = new Map<number, Slot[]>();
  readonly #reserved: Reserved;
  // The variables a left-out slot takes where the node being decoded is.
  #implicit: ReadonlySet<Slot>;

  // Free slots decode to the given variables; a binder never takes a reserved name, so it cannot shadow a global. The
  // Variables a left-out slot takes are the declaration's unnamed effects.
  public constructor(free: Readonly<ReadonlyMap<Slot, CapabilityInstance>>, scene: { readonly reserved: Reserved; readonly implicit: Readonly<ReadonlySet<Slot>> }) {
    for (const [slot, variable] of free) { this.#bindVariable(slot, variable); }
    this.#reserved = scene.reserved;
    this.#implicit = scene.implicit;
  }

  #bindVariable(slot: Slot, variable: CapabilityInstance): void {
    const id = writtenId(variable);
    this.#variables.set(slot, variable);
    this.#used.set(id, (this.#used.get(id) ?? 0) + 1);
    this.#bound.set(id, [...this.#bound.get(id) ?? [], slot]);
  }

  #unbind(slot: Slot, variable: CapabilityInstance): void {
    const id = writtenId(variable);
    this.#variables.delete(slot);
    this.#bound.set(id, (this.#bound.get(id) ?? []).slice(0, -1));
    const count = (this.#used.get(id) ?? 1) - 1;
    if (count === 0) { this.#used.delete(id); }
    else { this.#used.set(id, count); }
  }

  #taken(name: string): boolean {
    return this.#used.has(nameId(name)) || this.#reserved.has(name);
  }

  // A binder keeps its source name unless that would shadow a name in scope. A new name stays in the LTIR ident token
  // ([A-Za-z_0-9]+), since the printed program is parsed again.
  #fresh(hint: string): string {
    if (!this.#taken(hint)) { return hint; }
    let index = 1;
    while (this.#taken(`${hint}_o${index}`)) { index += 1; }
    return `${hint}_o${index}`;
  }

  #variable(slot: Slot): CapabilityInstance {
    const variable = this.#variables.get(slot);
    if (variable === undefined) { throw new Error(`internal error: the optimized LMIR has an unbound slot ${String(slot)}`); }
    if (this.#bound.get(writtenId(variable))?.at(-1) !== slot) { throw new Error(`internal error: the optimized LMIR names ${variable.capability} where another binder of that variable shadows it`); }
    return variable;
  }

  #child(expression: Readonly<RecExpr<OptNode>>, index: number): Parsed {
    const next = expression.children.at(index);
    if (next === undefined) { throw new Error("internal error: an optimized LMIR node is missing a child"); }
    return { ...unparsed, children: [this.term(next)] };
  }

  #part(part: Readonly<Part>, expression: Readonly<RecExpr<OptNode>>, at: Readonly<Position>): Parsed {
    if (part.kind === "slot") { return { ...unparsed, references: [this.#variable(part.slot)], implicit: [this.#implicit.has(part.slot)] }; }
    if (part.kind === "type") { return { ...unparsed, types: [this.#variable(part.slot)] }; }
    if (part.kind === "child") { return this.#child(expression, at.children); }
    return this.#binder(part, expression, at);
  }

  // A binder's name, in scope while its body decodes.
  #binder(part: Readonly<Extract<Part, { readonly kind: "bind" }>>, expression: Readonly<RecExpr<OptNode>>, at: Readonly<Position>): Parsed {
    const variable = expression.node.exact.at(at.binders) ?? { capability: this.#fresh(expression.node.hints.at(at.binders) ?? "x"), loc: nowhere };
    this.#bindVariable(part.slot, variable);
    const inner = this.#walk(part.body, expression, { binders: at.binders + 1, children: at.children });
    this.#unbind(part.slot, variable);
    return joined({ ...unparsed, binders: [variable.capability], bound: [variable] }, inner);
  }

  // The parts in order, since a binder's name must be in scope while its body decodes.
  #walk(parts: readonly Part[], expression: Readonly<RecExpr<OptNode>>, start: Readonly<Position>): Parsed {
    let parsed = unparsed;
    for (const part of parts) {
      parsed = joined(parsed, this.#part(part, expression, { binders: start.binders + parsed.binders.length, children: start.children + parsed.children.length }));
    }
    return parsed;
  }

  public term(expression: RecExpr<OptNode>): Term {
    const { source, parts, slotted } = expression.node;
    const around = this.#implicit;
    // A function's references are its filled effects, read where it is written; its body sees its own effect set.
    const references = source.kind === "function" ? parts.filter((part) => part.kind === "slot") : [];
    const outside = this.#walk(references, expression, { binders: 0, children: 0 });
    this.#implicit = implicitInside(expression.node, around);
    const inside = this.#walk(parts.slice(references.length), expression, { binders: 0, children: 0 });
    this.#implicit = around;
    const decoded = withoutAllocator({ ...joined(outside, inside), slotted, node: expression.node });
    const assembled = isValue(source) ? dispatch<Value, Value["kind"], Assemble>(source, assembling)(decoded) : dispatch<Comput, Comput["kind"], Assemble>(source, assembling)(decoded);
    return unlabeled(assembled, { references: decoded.types, binders: decoded.bound });
  }
}

// A placeholder child of a term a rule builds; the parts give the real children.
const hole = (loc: Loc): Comput => ({ kind: "return", value: { kind: "tag", value: "", loc }, loc });

export { Decoder, hole };
export type { Reserved };
