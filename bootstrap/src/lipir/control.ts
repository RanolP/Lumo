import type { At, Env, LoopTarget, Of, Projection, Scope, TailContext } from "#src/lipir/projection.ts";
import type { Binder, Expr, Pattern as LipirPattern, Stmt, SwitchCase, Type } from "#src/lipir/syntax.ts";
import type { TypedComput, TypedFunctionDeclaration, TypedValue, TypedWithJoin } from "#src/typing/typed.ts";
import { alternatives, fieldTypes } from "#src/lipir/subtype.ts";
import { contextSites, lastOf, loopName } from "#src/lowering/tail-loops.ts";
import { empty, returned, selectorType, selectorValue, strip, variable } from "#src/lipir/projection.ts";
import type { Pattern } from "#src/syntax.ts";
import { joinsOf } from "#src/with-entries.ts";
import { letVariable } from "#src/lipir/shared-captures.ts";
import { typeText } from "#src/lipir/type-text.ts";
import { usesOf } from "#src/lipir/names.ts";

// Lets, matches, joins and jumps as LIPIR statements: a match is a switch, a block's joins are the cases of one loop, and
// A jump assigns its join's parameters and continues the loop.

interface Jump { readonly name: string; readonly arguments: readonly TypedValue[] }
interface Loop { readonly label: string; readonly selector?: string; readonly targets: readonly LoopTarget[] }

// The operands of a jump, through temporaries when an operand reads a parameter assigned before it.
const staged = (values: readonly Expr[], target: Readonly<LoopTarget>, projection: Projection): { readonly stmts: readonly Stmt[]; readonly values: readonly Expr[] } => {
  const crossed = values.some((value, index) => target.parameters.some(({ name }, earlier) => earlier < index && usesOf(value).has(name)));
  if (!crossed) {return { stmts: [], values };}
  const temporaries: readonly Binder[] = target.parameters.map(({ type }) => ({ name: projection.local("argument", type), type }));
  return { stmts: values.map((value, index): Stmt => ({ kind: "let", name: temporaries[index].name, type: temporaries[index].type, value })), values: temporaries.map((temporary) => variable(temporary.name)) };
};

// A jump assigns the join's parameters, selects the join's case and continues its loop.
const jumpStmts = (jump: Jump, scope: Readonly<Scope>, projection: Projection): readonly Stmt[] => {
  const target = scope.loops.get(jump.name);
  if (target === undefined) {throw new Error(`internal error: jump ${jump.name} outside tail position`);}
  const operands = staged(jump.arguments.map((argument) => projection.value(argument, scope)), target, projection);
  const assigned = target.parameters.flatMap((parameter, index): Stmt[] => {
    const value = operands.values.at(index);
    if (value === undefined) {throw new Error(`internal error: jump ${jump.name} misses an argument`);}
    return value.kind === "var" && value.name === parameter.name ? [] : [{ kind: "assign", name: parameter.name, value }];
  });
  const select: readonly Stmt[] = target.selector === undefined ? [] : [{ kind: "assign", name: target.selector.name, value: selectorValue(target.selector.index) }];
  return [...operands.stmts, ...assigned, ...select, { kind: "continue", label: target.label }];
};

// The tag of the variant an expression builds, through the cell that holds it.
const headTag = (expr: Expr): { readonly tag?: string } => {
  const value = expr.kind === "new" ? expr.value : expr;
  return value.kind === "record" && value.variant === true && value.items[0]?.kind === "tag" ? { tag: value.items[0].value } : {};
};

// A context site builds its cell with the hole empty, fills the current hole with it and makes its own hole current,
// Then jumps to the next round with the self call's arguments. Lets before the self call float out ahead of it.
const siteStmts = (node: Of<"let">, at: Readonly<At>, projection: Projection): readonly Stmt[] => {
  if (node.value.kind === "let") {return projection.comput({ ...node.value, body: { ...node, value: node.value.body }, type: node.type }, at);}
  const { scope } = at;
  const site = scope.context?.sites.get(node.value);
  if (node.value.kind !== "call" || scope.context === undefined || site === undefined) {throw new Error("internal error: a context site without its call");}
  const type = projection.lowering.lower(node.body.type);
  const cell = projection.local("cell", type);
  const built = projection.bound(node.body, { ...scope, env: new Map([...scope.env, [node.name, empty]]) }, "built");
  return [
    ...built.stmts,
    { kind: "let", name: cell, type, value: built.expr },
    { kind: "fill", hole: variable(scope.context.hole), value: variable(cell) },
    { kind: "assign", name: scope.context.hole, value: { kind: "hole", cell: variable(cell), index: site.hole, type: scope.context.result, ...headTag(built.expr) } },
    ...jumpStmts({ name: loopName, arguments: node.value.arguments }, scope, projection),
  ];
};

// A let names its value's variable; a computation that needs control flow assigns it first.
const letStmts = (node: Of<"let">, at: Readonly<At>, projection: Projection): readonly Stmt[] => {
  if (at.scope.context?.sites.has(lastOf(node.value)) === true) {return siteStmts(node, at, projection);}
  const value = projection.named(node.value, at.scope, node.name === "_" ? "discard" : "value");
  const own = letVariable(node, value.expr, { env: at.scope.env, projection });
  const env = node.name === "_" ? at.scope.env : new Map([...at.scope.env, [node.name, own.expr]]);
  return [...value.stmts, ...own.stmts, ...projection.comput(node.body, { ...at, scope: { ...at.scope, env } })];
};

interface Projected { readonly pattern: LipirPattern; readonly env: Env }
interface Matched { readonly env: Env; readonly type: Type }

// A record pattern's items, each matched against the type its field has in the subject's type by `item`.
const recordPattern = (patterns: readonly Pattern[], { env, type, item }: Matched & { readonly item: (pattern: Pattern, matched: Matched) => Projected }, projection: Projection): Projected => {
  const parts = fieldTypes(projection.declarations, type, patterns.map((part) => part.kind === "tagPattern" ? part.value : undefined));
  if (parts === undefined) {throw new Error(`internal error: a pattern no alternative of ${typeText(type)} matches`);}
  let current = env;
  const items = patterns.map((part, index) => {
    const projected = item(part, { env: current, type: parts[index] });
    current = projected.env;
    return projected.pattern;
  });
  return { pattern: { kind: "record", items }, env: current };
};

// A tag case of an integer tests its value.
const tagPattern = (value: string, type: Type, projection: Projection): LipirPattern => {
  const parts = alternatives(projection.declarations, type);
  const integer = parts.some((part) => part.kind === "tag" && part.value === value) ? undefined : parts.find((part) => part.kind === "int");
  return integer === undefined ? { kind: "tag", value } : { kind: "int", value, type: integer.name };
};

// A pattern binds each capture to a variable of the type its part has in the subject's type.
const patternOf = (pattern: Pattern, { env, type }: Matched, projection: Projection): Projected => {
  if (pattern.kind === "capturePattern") {
    const name = projection.local("value", type);
    return { pattern: { kind: "bind", name, type }, env: new Map([...env, [pattern.name, variable(name)]]) };
  }
  if (pattern.kind === "tagPattern") {return { pattern: tagPattern(pattern.value, type, projection), env };}
  return recordPattern(pattern.items, { env, type, item: (part, matched) => patternOf(part, matched, projection) }, projection);
};

const matchStmts = (node: Of<"match">, at: Readonly<At>, projection: Projection): readonly Stmt[] => {
  const subject = projection.value(node.value, at.scope);
  const type = projection.lowering.lower(node.value.type);
  const cases = node.cases.map((matchCase): SwitchCase => {
    const projected = patternOf(matchCase.pattern, { env: at.scope.env, type }, projection);
    return { pattern: projected.pattern, body: projection.comput(matchCase.body, { ...at, scope: { ...at.scope, env: projected.env } }) };
  });
  if (subject.kind === "var") {return [{ kind: "switch", value: subject, cases }];}
  const name = projection.local("match", type);
  return [{ kind: "let", name, type, value: subject }, { kind: "switch", value: variable(name), cases }];
};

// A loop of one join that the block enters directly needs no case selector.
const loopOf = (joins: readonly TypedWithJoin[], direct: boolean, projection: Projection): Loop => {
  const label = projection.fresh("loop");
  const selector = joins.length > 1 || !direct ? projection.local("selected", selectorType) : undefined;
  const targets = joins.map((join, index): LoopTarget => ({ label, parameters: join.parameters.map(({ type }) => {
    const lowered = projection.lowering.lower(type);
    return { name: projection.local("parameter", lowered), type: lowered };
  }), ...selector === undefined ? {} : { selector: { name: selector, index } } }));
  return { label, ...selector === undefined ? {} : { selector }, targets };
};

// Inside the loop the joins are in scope, and a result assigned there leaves the loop.
const insideLoop = (joins: readonly TypedWithJoin[], loop: Readonly<Loop>, at: Readonly<At>): At => ({
  scope: { ...at.scope, loops: new Map([...at.scope.loops, ...joins.map((join, index) => [join.name, loop.targets[index]] as const)]) },
  dest: at.dest.kind === "assign" && at.dest.exit === undefined ? { ...at.dest, exit: loop.label } : at.dest,
});

const joinBody = (join: TypedWithJoin, { at, target }: { readonly at: At; readonly target: LoopTarget }, projection: Projection): readonly Stmt[] => {
  const parameters = join.parameters.map(({ name }, position) => [name, variable(target.parameters[position].name)] as const);
  return projection.comput(join.joinBody, { ...at, scope: { ...at.scope, env: new Map([...at.scope.env, ...parameters]) } });
};

// The loop's body: the one join's, or a switch over the joins and, when the block does not enter a join directly, the
// Block's body as the last case.
const loopBody = (body: Of<"with">["body"], parts: { readonly loop: Loop; readonly cases: readonly (readonly Stmt[])[]; readonly direct: boolean; readonly inside: At }, projection: Projection): readonly Stmt[] => {
  const { loop, cases, direct, inside } = parts;
  if (loop.selector === undefined) {return cases.at(0) ?? [];}
  const entry: readonly SwitchCase[] = direct ? [] : [{ pattern: { kind: "int", value: String(cases.length), type: "u32" }, body: projection.comput(body, inside) }];
  return [{ kind: "switch", value: variable(loop.selector), cases: [...cases.map((stmts, index): SwitchCase => ({ pattern: { kind: "int", value: String(index), type: "u32" }, body: stmts })), ...entry] }];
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
  const declared = [...loop.selector === undefined ? [] : [{ name: loop.selector, type: selectorType }], ...loop.targets.flatMap(({ parameters }) => parameters)].map((binder): Stmt => ({ kind: "let", name: binder.name, type: binder.type }));
  return [...declared, ...direct === undefined ? [{ kind: "assign", name: loop.selector ?? "", value: selectorValue(joins.length) } as const] : jumpStmts(direct, inside.scope, projection).slice(0, -1), { kind: "loop", label: loop.label, body: loopBody(node.body, { loop, cases, direct: direct !== undefined, inside }, projection) }];
};

// A body whose self calls under constructors loop: a cell holds the result's first hole, each site fills the current
// Hole with the cell it builds, and the value the last round computes fills the last hole.
const filled = (body: TypedComput, { scope, context }: { readonly scope: Scope; readonly context: TailContext }, projection: Projection): readonly Stmt[] => {
  const { result } = context;
  const startType: Type = { kind: "cell", body: { kind: "record", items: [result] } };
  const holeType: Type = { kind: "hole", value: result };
  const [start, hole, value] = [projection.local("start", startType), projection.local("hole", holeType), projection.local("result", result)];
  return [
    { kind: "let", name: start, type: startType, value: { kind: "new", type: startType, value: { kind: "record", items: [empty] } } },
    { kind: "let", name: hole, type: holeType, value: { kind: "hole", cell: variable(start), index: 0, type: result } },
    { kind: "let", name: value, type: result },
    ...projection.comput(body, { scope: { ...scope, context: { ...context, hole }, owed: [...scope.owed ?? [], start] }, dest: { kind: "assign", name: value } }),
    { kind: "fill", hole: variable(hole), value: variable(value) },
    { kind: "return", value: { kind: "field", record: { kind: "unroll", cell: variable(start) }, index: 0 } },
  ];
};

// A top-level function's body; one with constructor contexts fills their holes in a loop.
const functionBody = (declaration: TypedFunctionDeclaration, { scope, result }: { readonly scope: Scope; readonly result: Type }, projection: Projection): readonly Stmt[] => {
  const sites = contextSites(declaration.body, declaration);
  if (sites.size === 0) {return projection.comput(declaration.body, { scope, dest: returned });}
  return filled(declaration.body, { scope, context: { sites, hole: "", result } }, projection);
};

export { blockStmts, functionBody, jumpStmts, letStmts, matchStmts };
