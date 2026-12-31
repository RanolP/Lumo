import type { Binding, Expression } from "#src/lumo/typing/elaborated.ts";
import type { EffectFacts, SuppliedFacts } from "#src/lumo/lowering/integers.ts";
import { boxedReferences, builtCells, heldByThunk, instantiated, isAlloc, ownEffects, withoutName } from "#src/lumo/lowering/integers.ts";
import { children, patternBindings } from "#src/lumo/typing/elaborated.ts";
import type { EffectReference } from "#src/syntax.ts";
import { unreachable } from "#src/diagnostic.ts";

type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;
type Block = Extract<Expression, { readonly kind: "block" }>;
type Match = Extract<Expression, { readonly kind: "match" }>;
type Call = Extract<Expression, { readonly kind: "call" }>;
// What the analysis of a body reads besides the body: the effect rules' facts, what each of the module's functions'
// Results hold, and which functions are imported.
interface BodyFacts extends SuppliedFacts { readonly holds: Requirements; readonly imported: Readonly<ReadonlySet<Binding>> }
// What an expression requires, what its value holds, what the closures its value is made of hold, and the requirements
// The values it puts in box slots and the closures it makes capture.
interface NodeCaptures {
  readonly required: readonly EffectReference[];
  readonly runtime: readonly EffectReference[];
  readonly closures: readonly EffectReference[];
  readonly captured: readonly EffectReference[];
}
// Which of a block's lets each of its statements and its result names, and whether each arm of a match names what its
// Pattern binds: what the analysis of a block or a match learns from the references below it.
interface Lexical { readonly reached?: readonly Expression[]; readonly bound?: readonly boolean[] }
type Of = (expression: Expression) => NodeCaptures;

// The values of a block's lets that its result reaches, directly or through later lets: `{ let ys = List.cons(x, xs); ys }`
// Returns what the cons holds. `named` has the lets each statement, and last the result, names.
const reachedLets = (block: Block, named: readonly Readonly<ReadonlySet<Binding>>[], facts: EffectFacts): readonly Expression[] => {
  const reached = new Set(named.at(-1));
  return block.statements.toReversed().flatMap((statement, back) => {
    if (statement.kind !== "let" || !reached.has(statement.binding) || !facts.cells.containsCell(statement.binding.type)) { return []; }
    for (const binding of named[block.statements.length - 1 - back]) { reached.add(binding); }
    return [statement.value];
  });
};

const callRuntime = (call: Call, of: Of, facts: BodyFacts): readonly EffectReference[] => {
  const { callee } = call;
  if (!facts.cells.containsCell(call.type)) { return []; }
  // The result is what the callee's result holds, at the call's type arguments. It may be an argument handed back, as an
  // Impl's clause may return one, so it holds what its arguments hold, or a cell an impl the call builds makes from the
  // Alloc it takes. An imported function's body is not here, so its result may hold a cell from any Alloc it requires.
  const held = callee.kind === "reference" ? facts.holds.get(callee.binding) : undefined;
  const handedBack = call.arguments.flatMap((argument) => facts.cells.containsCell(argument.slotType) ? of(argument.expression).runtime : []);
  const builtByImpls = facts.supplies.taken(call, facts.effects).filter((effect) => isAlloc(effect));
  const builtByImported = callee.kind === "reference" && facts.imported.has(callee.binding) ? instantiated(call, facts.effects.get(callee.binding) ?? []).filter((effect) => isAlloc(effect)).map((effect) => withoutName(effect)) : [];
  return [...held === undefined ? [] : instantiated(call, held), ...handedBack, ...builtByImpls, ...builtByImported];
};
// What a value holds. Only returned closures carry runtime locality; evaluating an integer computation does not.
const runtime = (expression: Expression, { of, facts, lexical }: { readonly of: Of; readonly facts: BodyFacts; readonly lexical: Lexical }): readonly EffectReference[] => {
  switch (expression.kind) {
    // A closure holds what its body requires, and the Alloc it is built from when it holds anything.
    case "closure": { const body = of(expression.body).required; return [...body, ...builtCells(expression, body, facts.cells)]; }
    case "reference": { return heldByThunk(expression, facts.effects); }
    case "tuple": case "variant": { return [...expression.fields.flatMap((field) => facts.cells.containsCell(field.slotType) ? of(field.expression).runtime : []), ...builtCells(expression, [], facts.cells)]; }
    case "block": { return expression.result === undefined ? [] : [expression.result, ...lexical.reached ?? []].flatMap((node) => of(node).runtime); }
    // An arm that returns what its pattern bound returns what the match's subject holds, as a mut call's threaded result does.
    case "match": { return expression.arms.flatMap((arm, index) => [arm.body, ...lexical.bound?.[index] === true && facts.cells.containsCell(expression.subject.type) ? [expression.subject] : []]).flatMap((node) => of(node).runtime); }
    case "call": { return callRuntime(expression, of, facts); }
    case "integer": case "float": case "string": case "unit": case "assign": case "abort": { return []; }
    default: { return unreachable(expression); }
  }
};
// What the closures a value is made of hold: a closure holds the requirements of the function it is made in, by that
// Function's names, never a handler a with or a call builds around it. A closure's own is what it holds.
const closures = (expression: Expression, of: Of, facts: EffectFacts): readonly EffectReference[] => {
  switch (expression.kind) {
    case "tuple": case "variant": { return expression.fields.flatMap((field) => facts.cells.containsCell(field.slotType) ? of(field.expression).closures : []); }
    case "block": { return expression.result === undefined ? [] : of(expression.result).closures; }
    case "match": { return expression.arms.flatMap((arm) => of(arm.body).closures); }
    case "closure": case "call": case "reference": case "integer": case "float": case "string": case "unit": case "assign": case "abort": { return []; }
    default: { return unreachable(expression); }
  }
};
const required = (expression: Expression, of: Of, facts: SuppliedFacts): readonly EffectReference[] => {
  const inner = children(expression).flatMap((child) => of(child).required);
  const nested = expression.kind === "block" ? facts.supplies.unmet(expression, inner) : inner;
  return [...ownEffects(expression, facts, (body) => of(body).required), ...nested, ...builtCells(expression, nested, facts.cells)];
};
const captured = (expression: Expression, of: Of, facts: EffectFacts): readonly EffectReference[] => expression.kind === "closure" ? of(expression.body).required : [...boxedReferences(expression, facts), ...children(expression).flatMap((child) => of(child).captured)];

// One walk over a body, children first, that records each expression's captures in `nodes`. A reference tells the block
// That declares its binding, or the arm whose pattern binds it, that the statement or arm it is in names it.
const Walk = class {
  private readonly owners = new Map<Binding, { current: number; readonly named: Set<Binding>[] }>();
  private readonly arms = new Map<Binding, { named: boolean }>();
  private readonly nodes: Readonly<Map<Expression, NodeCaptures>>;
  private readonly facts: BodyFacts;
  public constructor(nodes: Readonly<Map<Expression, NodeCaptures>>, facts: BodyFacts) { this.nodes = nodes; this.facts = facts; }
  public visit(expression: Expression): NodeCaptures {
    if (expression.kind === "block") { return this.block(expression); }
    if (expression.kind === "match") { return this.match(expression); }
    if (expression.kind === "reference") { this.name(expression.binding); }
    for (const child of children(expression)) { this.visit(child); }
    return this.record(expression, {});
  }
  private name(binding: Binding): void {
    const owner = this.owners.get(binding);
    owner?.named[owner.current].add(binding);
    const arm = this.arms.get(binding);
    if (arm !== undefined) { arm.named = true; }
  }
  // An impl written in a with has its fns' bodies walked apart: what they name is not what the block names.
  private block(expression: Block): NodeCaptures {
    for (const method of (expression.chosen ?? []).flatMap((resolution) => resolution.impl.inline ?? [])) { new Walk(this.nodes, this.facts).visit(method.body); }
    const owner = { current: 0, named: [...expression.statements, expression].map(() => new Set<Binding>()) };
    for (const statement of expression.statements) { if (statement.kind === "let") { this.owners.set(statement.binding, owner); } }
    for (const [index, child] of children(expression).entries()) { owner.current = index; this.visit(child); }
    return this.record(expression, { reached: expression.result === undefined ? [] : reachedLets(expression, owner.named, this.facts) });
  }
  private match(expression: Match): NodeCaptures {
    this.visit(expression.subject);
    // A guard's value is not the arm's, so naming a pattern's binding there does not make the arm return it.
    const bound = expression.arms.map((arm) => {
      if (arm.guard !== undefined) { this.visit(arm.guard); }
      const named = { named: false };
      for (const binding of patternBindings(arm.patterns[0])) { this.arms.set(binding, named); }
      this.visit(arm.body);
      return named.named;
    });
    return this.record(expression, { bound });
  }
  private record(expression: Expression, lexical: Lexical): NodeCaptures {
    const of = (node: Expression): NodeCaptures => this.nodes.get(node) ?? this.visit(node);
    const held = runtime(expression, { of, facts: this.facts, lexical });
    const node = { required: required(expression, of, this.facts), runtime: held, closures: expression.kind === "closure" ? held : closures(expression, of, this.facts), captured: captured(expression, of, this.facts) };
    this.nodes.set(expression, node);
    return node;
  }
};

export { Walk };
export type { BodyFacts, NodeCaptures };
