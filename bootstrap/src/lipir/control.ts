import type { At, Env, LoopTarget, Of, Projection, Scope } from "#src/lipir/projection.ts";
import type { Expr, Pattern as LipirPattern, Stmt, SwitchCase } from "#src/lipir/syntax.ts";
import type { TypedValue, TypedWithJoin } from "#src/typing/typed.ts";
import { empty, selectorValue, strip, variable } from "#src/lipir/projection.ts";
import { lastOf, loopName } from "#src/lowering/tail-loops.ts";
import type { Pattern } from "#src/syntax.ts";
import { joinsOf } from "#src/with-entries.ts";
import { usesOf } from "#src/lipir/names.ts";

// Lets, matches, joins and jumps as LIPIR statements: a match is a switch, a block's joins are the cases of one loop, and
// A jump assigns its join's parameters and continues the loop.

interface Jump { readonly name: string; readonly arguments: readonly TypedValue[] }
interface Loop { readonly label: string; readonly selector?: string; readonly targets: readonly LoopTarget[] }

// The operands of a jump, through temporaries when an operand reads a parameter assigned before it.
const staged = (values: readonly Expr[], target: Readonly<LoopTarget>, projection: Projection): { readonly stmts: readonly Stmt[]; readonly values: readonly Expr[] } => {
  const crossed = values.some((value, index) => target.parameters.some((parameter, earlier) => earlier < index && usesOf(value).has(parameter)));
  if (!crossed) {return { stmts: [], values };}
  const temporaries = values.map(() => projection.fresh("argument"));
  return { stmts: values.map((value, index): Stmt => ({ kind: "let", name: temporaries[index], value })), values: temporaries.map((name) => variable(name)) };
};

// A jump assigns the join's parameters, selects the join's case and continues its loop.
const jumpStmts = (jump: Jump, scope: Readonly<Scope>, projection: Projection): readonly Stmt[] => {
  const target = scope.loops.get(jump.name);
  if (target === undefined) {throw new Error(`internal error: jump ${jump.name} outside tail position`);}
  const operands = staged(jump.arguments.map((argument) => projection.value(argument, scope)), target, projection);
  const assigned = target.parameters.flatMap((parameter, index): Stmt[] => {
    const value = operands.values.at(index);
    if (value === undefined) {throw new Error(`internal error: jump ${jump.name} misses an argument`);}
    return value.kind === "var" && value.name === parameter ? [] : [{ kind: "assign", name: parameter, value }];
  });
  const select: readonly Stmt[] = target.selector === undefined ? [] : [{ kind: "assign", name: target.selector.name, value: selectorValue(target.selector.index) }];
  return [...operands.stmts, ...assigned, ...select, { kind: "continue", label: target.label }];
};

// A context site builds its cell with the hole empty, fills the current hole with it and makes its own hole current,
// Then jumps to the next round with the self call's arguments. Lets before the self call float out ahead of it.
const siteStmts = (node: Of<"let">, at: Readonly<At>, projection: Projection): readonly Stmt[] => {
  if (node.value.kind === "let") {return projection.comput({ ...node.value, body: { ...node, value: node.value.body }, type: node.type }, at);}
  const { scope } = at;
  const site = scope.context?.sites.get(node.value);
  if (node.value.kind !== "call" || scope.context === undefined || site === undefined) {throw new Error("internal error: a context site without its call");}
  const [cell, { hole }] = [projection.fresh("cell"), scope.context];
  const built = projection.bound(node.body, { ...scope, env: new Map([...scope.env, [node.name, empty]]) }, "built");
  return [
    ...built.stmts,
    { kind: "let", name: cell, value: built.expr },
    { kind: "fill", hole: variable(hole), value: variable(cell) },
    { kind: "assign", name: hole, value: { kind: "hole", cell: variable(cell), index: site.hole } },
    ...jumpStmts({ name: loopName, arguments: node.value.arguments }, scope, projection),
  ];
};

// A let names its value's variable; a computation that needs control flow assigns it first.
const letStmts = (node: Of<"let">, at: Readonly<At>, projection: Projection): readonly Stmt[] => {
  if (at.scope.context?.sites.has(lastOf(node.value)) === true) {return siteStmts(node, at, projection);}
  const value = projection.named(node.value, at.scope, node.name === "_" ? "discard" : "value");
  const env = node.name === "_" ? at.scope.env : new Map([...at.scope.env, [node.name, value.expr]]);
  return [...value.stmts, ...projection.comput(node.body, { ...at, scope: { ...at.scope, env } })];
};

const patternOf = (pattern: Pattern, env: Env, projection: Projection): { readonly pattern: LipirPattern; readonly env: Env } => {
  if (pattern.kind === "capturePattern") {
    const name = projection.fresh("value");
    return { pattern: { kind: "bind", name }, env: new Map([...env, [pattern.name, variable(name)]]) };
  }
  if (pattern.kind === "tagPattern") {return { pattern: { kind: "tag", value: pattern.value }, env };}
  let current = env;
  const items = pattern.items.map((item) => {
    const projected = patternOf(item, current, projection);
    current = projected.env;
    return projected.pattern;
  });
  return { pattern: { kind: "record", items }, env: current };
};

const matchStmts = (node: Of<"match">, at: Readonly<At>, projection: Projection): readonly Stmt[] => {
  const subject = projection.value(node.value, at.scope);
  const cases = node.cases.map((matchCase): SwitchCase => {
    const projected = patternOf(matchCase.pattern, at.scope.env, projection);
    return { pattern: projected.pattern, body: projection.comput(matchCase.body, { ...at, scope: { ...at.scope, env: projected.env } }) };
  });
  if (subject.kind === "var") {return [{ kind: "switch", value: subject, cases }];}
  const name = projection.fresh("match");
  return [{ kind: "let", name, value: subject }, { kind: "switch", value: variable(name), cases }];
};

// A loop of one join that the block enters directly needs no case selector.
const loopOf = (joins: readonly TypedWithJoin[], direct: boolean, projection: Projection): Loop => {
  const label = projection.fresh("loop");
  const selector = joins.length > 1 || !direct ? projection.fresh("selected") : undefined;
  const targets = joins.map((join, index): LoopTarget => ({ label, parameters: join.parameters.map(() => projection.fresh("parameter")), ...selector === undefined ? {} : { selector: { name: selector, index } } }));
  return { label, ...selector === undefined ? {} : { selector }, targets };
};

// Inside the loop the joins are in scope, and a result assigned there leaves the loop.
const insideLoop = (joins: readonly TypedWithJoin[], loop: Readonly<Loop>, at: Readonly<At>): At => ({
  scope: { ...at.scope, loops: new Map([...at.scope.loops, ...joins.map((join, index) => [join.name, loop.targets[index]] as const)]) },
  dest: at.dest.kind === "assign" && at.dest.exit === undefined ? { ...at.dest, exit: loop.label } : at.dest,
});

const joinBody = (join: TypedWithJoin, { at, target }: { readonly at: At; readonly target: LoopTarget }, projection: Projection): readonly Stmt[] => {
  const parameters = join.parameters.map(({ name }, position) => [name, variable(target.parameters[position])] as const);
  return projection.comput(join.joinBody, { ...at, scope: { ...at.scope, env: new Map([...at.scope.env, ...parameters]) } });
};

// The loop's body: the one join's, or a switch over the joins and, when the block does not enter a join directly, the
// Block's body as the last case.
const loopBody = (body: Of<"with">["body"], parts: { readonly loop: Loop; readonly cases: readonly (readonly Stmt[])[]; readonly direct: boolean; readonly inside: At }, projection: Projection): readonly Stmt[] => {
  const { loop, cases, direct, inside } = parts;
  if (loop.selector === undefined) {return cases.at(0) ?? [];}
  const entry: readonly SwitchCase[] = direct ? [] : [{ pattern: { kind: "int", value: cases.length }, body: projection.comput(body, inside) }];
  return [{ kind: "switch", value: variable(loop.selector), cases: [...cases.map((stmts, index): SwitchCase => ({ pattern: { kind: "int", value: index }, body: stmts })), ...entry] }];
};

// A block's joins are the cases of one loop. When the block's body only jumps to one of them, the loop starts at that join.
const blockStmts = (node: Of<"with">, at: Readonly<At>, projection: Projection): readonly Stmt[] => {
  const joins = joinsOf(node.entries);
  if (joins.length === 0) {return projection.comput(node.body, at);}
  const entry = strip(node.body);
  const direct = entry.kind === "jump" && joins.some((join) => join.name === entry.name) ? entry : undefined;
  const loop = loopOf(joins, direct !== undefined, projection);
  const inside = insideLoop(joins, loop, at);
  const cases = joins.map((join, index) => joinBody(join, { at: inside, target: loop.targets[index] }, projection));
  const declared = [...loop.selector === undefined ? [] : [loop.selector], ...loop.targets.flatMap(({ parameters }) => parameters)].map((name): Stmt => ({ kind: "let", name }));
  return [...declared, ...direct === undefined ? [{ kind: "assign", name: loop.selector ?? "", value: selectorValue(joins.length) } as const] : jumpStmts(direct, inside.scope, projection).slice(0, -1), { kind: "loop", label: loop.label, body: loopBody(node.body, { loop, cases, direct: direct !== undefined, inside }, projection) }];
};

export { blockStmts, jumpStmts, letStmts, matchStmts };
