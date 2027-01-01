import type { Comput, FunctionDeclaration, Parameter, Program, TypeDeclaration, Value } from "#src/syntax.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { assignable, renamedValues } from "#src/types/equivalence.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { JoinTypes } from "#src/lowering/tail-captures.ts";
import { effectInstance } from "#src/effects/arguments.ts";
import { freeNames } from "#src/scope/traverse.ts";
import { isComputation } from "#src/types/normalize.ts";
import { joinTypes } from "#src/lowering/tail-captures.ts";
import { writtenDeclaration } from "#src/typing/written.ts";
import { writtenId } from "#src/effects/variables.ts";

// What an identity continuation hands back: a name, or a tuple of what it rebuilt from a matched tuple.
type Shape = { readonly kind: "name"; readonly name: string } | { readonly kind: "tuple"; readonly items: readonly Shape[] };
type Of<Kind extends Comput["kind"]> = Extract<Comput, { kind: Kind }>;
type Self = Pick<FunctionDeclaration, "name" | "typeParameters" | "parameters">;
// The function being looped, the aliases its parameter types expand through, the rewrite of a tail computation, and
// Whether a self call in tail position may jump.
interface Loop { readonly self: Self; readonly aliases: Aliases; readonly tails: (node: Comput) => Comput | undefined; readonly accepts: (node: Of<"call">) => boolean; readonly passed: (node: Of<"call">) => readonly Value[] }

// A function's computation parameters by index, the items of a list by parameter that stand for its other parameters, and
// Whether a self call passes every computation parameter on as it is.
interface Split { readonly computations: Readonly<ReadonlySet<number>>; readonly values: <Item>(items: readonly Item[]) => Item[]; readonly passesOn: (node: Of<"call">) => boolean }

// A context site: the self call, the index its result takes in the rolled tuple, and the tuple's tag, which picks the
// Variant of a sum the cell holds.
interface ContextSite { readonly call: Of<"call">; readonly hole: number; readonly tag?: string }

// The join a function's body becomes when its self calls loop.
const loopName = "tail";

const strip = (value: Value): Value => value.kind === "assertValue" ? strip(value.value) : value;
const stripComput = (node: Comput): Comput => node.kind === "assertComput" ? stripComput(node.value) : node;

const namesOf = (shape: Shape): readonly string[] => shape.kind === "name" ? [shape.name] : shape.items.flatMap(namesOf);

const matches = (value: Value, shape: Shape): boolean => {
  const stripped = strip(value);
  if (shape.kind === "name") {return stripped.kind === "name" && stripped.name === shape.name;}
  return stripped.kind === "tuple" && stripped.items.length === shape.items.length && stripped.items.every((item, index) => {
    const part = shape.items.at(index);
    return part !== undefined && matches(item, part);
  });
};

// Replaces the name `from` with `to`, unless a name of `to` would shadow another part of the shape.
const replace = (shape: Shape, from: string, to: Shape): Shape | undefined => {
  const others = namesOf(shape).filter((name) => name !== from);
  if (others.length === namesOf(shape).length || namesOf(to).some((name) => others.includes(name))) {return undefined;}
  const swap = (part: Shape): Shape => {
    if (part.kind === "tuple") {return { kind: "tuple", items: part.items.map(swap) };}
    return part.name === from ? to : part;
  };
  return swap(shape);
};

// One step through an identity continuation: the computation it continues into and what that must hand back.
interface Step { readonly node: Comput; readonly shape: Shape }
const renamedStep = (node: Of<"let">, shape: Shape): Step | undefined => {
  const value = node.value.kind === "return" ? strip(node.value.value) : undefined;
  const renamed = node.name !== "_" && value?.kind === "name" ? replace(shape, value.name, { kind: "name", name: node.name }) : undefined;
  return renamed && { node: node.body, shape: renamed };
};
const unpackedStep = (node: Comput, shape: Shape): Step | undefined => {
  const only = node.kind === "match" && node.cases.length === 1 ? node.cases.at(0) : undefined;
  const value = node.kind === "match" ? strip(node.value) : undefined;
  if (only?.pattern.kind !== "tuplePattern" || value?.kind !== "name") {return undefined;}
  const captures = only.pattern.items.flatMap((item): Shape[] => item.kind === "capturePattern" ? [{ kind: "name", name: item.name }] : []);
  const unpacked = captures.length === only.pattern.items.length ? replace(shape, value.name, { kind: "tuple", items: captures }) : undefined;
  return unpacked && { node: only.body, shape: unpacked };
};

// Whether a computation only hands back what `shape` names, renamed or unpacked and repacked: Lumo threads mut
// Parameters through results this way, so the call whose result it continues is still in tail position. A let of an
// Identity continuation names what the shape does, so one of them may continue another.
const isIdentity = (node: Comput, shape: Shape): boolean => {
  if (node.kind === "return") {return matches(node.value, shape);}
  if (node.kind === "let" && node.value.kind !== "return" && node.name !== "_" && isIdentity(node.value, shape)) {return isIdentity(node.body, { kind: "name", name: node.name });}
  const next = node.kind === "let" ? renamedStep(node, shape) : unpackedStep(node, shape);
  return next !== undefined && isIdentity(next.node, next.shape);
};

// A self call passes the function's own type parameters.
const isSelfCall = (node: Comput, self: Self): node is Of<"call"> => {
  if (node.kind !== "call" || node.callee.kind !== "name" || node.callee.name !== self.name || node.capabilityArguments.length > 0) {return false;}
  return node.typeArguments.length === self.typeParameters.length
    && node.typeArguments.every((type, index) => type.kind === "name" && type.args.length === 0 && type.name === self.typeParameters.at(index)?.name);
};

/**
 * What a chain of lets ends in. A target floats the lets of a context site's value out to reach its call: their binders
 * are numbered from the site's own binder up, so none shadows a name the cell uses.
 * @param {Comput} node A let's value.
 * @returns {Comput} The body of its last let, or the value itself.
 */
const lastOf = (node: Comput): Comput => node.kind === "let" ? lastOf(node.body) : node;

// The items of the tuple a computation returns rolled into a cell.
const cellItems = (node: Comput): readonly Value[] | undefined => {
  const body = stripComput(node);
  const rolled = body.kind === "return" ? strip(body.value) : undefined;
  const cell = rolled?.kind === "roll" ? strip(rolled.value) : undefined;
  return cell?.kind === "tuple" ? cell.items.map(strip) : undefined;
};

/**
 * The self call a constructor context wraps, as in `let r = f(…) in return roll((…, r, …))`, where lets may come before
 * the call, and the position it leaves
 * for the call's result: a target may build the cell first, loop, and let the next round fill the position.
 * @param {Comput} node A computation in tail position of the function.
 * @param {Self} self The function.
 * @returns {ContextSite | undefined} The site, or undefined when the node is no such context.
 */
const contextSite = (node: Comput, self: Self): ContextSite | undefined => {
  const call = node.kind === "let" ? lastOf(node.value) : node;
  const items = node.kind === "let" && isSelfCall(call, self) ? cellItems(node.body) : undefined;
  if (node.kind !== "let" || call.kind !== "call" || items === undefined) {return undefined;}
  const hole = items.findIndex((item) => item.kind === "name" && item.name === node.name);
  const others = items.filter((_item, index) => index !== hole);
  const filled = hole !== -1 && others.every((item) => item.kind === "tag" || item.kind === "name" && item.name !== node.name);
  const tag = items.at(0);
  return filled ? { call, hole, ...tag?.kind === "tag" ? { tag: tag.value } : {} } : undefined;
};

/**
 * Every computation in tail position of a function body, outermost first. A handler's with block, a thunk and a function
 * start a new frame, so nothing inside them is in tail position.
 * @param {Comput} node The body.
 * @returns {readonly Comput[]} The computations, each a let, match or assertComput the next ones sit in, or a leaf.
 */
const continued = (node: Comput): readonly Comput[] => {
  if (node.kind === "let") {return [node.body];}
  if (node.kind === "assertComput") {return [node.value];}
  return node.kind === "match" ? node.cases.map(({ body }) => body) : [];
};
const tailPositions = (node: Comput): readonly Comput[] => [node, ...continued(node).flatMap((child) => tailPositions(child))];

// Whether a clause's call passes the clause's parameters on in order.
const forwards = (call: Of<"call">, parameters: readonly Parameter[]): boolean => call.arguments.length === parameters.length && call.arguments.every((argument, index) => {
  const value = strip(argument);
  return value.kind === "name" && value.name === parameters.at(index)?.name;
});
const replaceLast = (node: Comput, last: Comput): Comput => node.kind === "let" ? { ...node, body: replaceLast(node.body, last) } : last;
// The clause a with's single handler runs for the operation its body performs last, with the variable it is bound to.
const lastClause = (node: Of<"with">): { readonly perform: Of<"perform">; readonly clause: Comput } | undefined => {
  const entry = node.entries.length === 1 ? node.entries.at(0) : undefined;
  const last = lastOf(node.body);
  if (entry?.kind !== "handlerEntry" || entry.bindings.length !== 1 || entry.handler.kind !== "handler" || last.kind !== "perform") {return undefined;}
  const bound = entry.bindings.some(({ name }) => name === last.capability) && (last.capabilityArguments ?? []).length === 0;
  const clause = entry.handler.capabilities.flatMap(({ entries }) => entries).find(({ tag }) => tag === last.tag)?.value;
  return bound && clause !== undefined ? { perform: last, clause } : undefined;
};
/**
 * The body of a with that lowering wrapped around a self call for an impl the function's bounds do not meet, as a
 * recursive impl fn's `PartialEq.eq(…)` on Self: the handler captures nothing and its clause only calls the function,
 * so performing the operation last is the self call, and the with can go once nothing else uses its handler.
 * @param {Of<"with">} node The with.
 * @param {Self} self The function.
 * @returns {Comput | undefined} The body ending in the self call, or undefined when the with is not such a wrapper.
 */
const unwrapped = (node: Of<"with">, self: Self): Comput | undefined => {
  const found = lastClause(node);
  const clause = found?.clause;
  if (found === undefined || clause?.kind !== "function" || clause.aborts || !isSelfCall(clause.body, self) || !forwards(clause.body, clause.parameters)) {return undefined;}
  const body = replaceLast(node.body, { ...clause.body, loc: found.perform.loc, arguments: found.perform.arguments });
  const performed = writtenId(effectInstance(found.perform, found.perform.loc));
  return freeNames(body).capabilities.some((variable) => writtenId(variable) === performed) ? undefined : body;
};

// A join fixes the function's capture variables at the sets its self calls pass, so a call that passes more cannot jump.
const jumpable = (node: Of<"call">, { aliases, join, split }: { readonly aliases: Aliases; readonly join: JoinTypes; readonly split: Split }): boolean => node.arguments.every((argument, index) => {
  if (split.computations.has(index)) {return true;}
  const parameter = join.parameters.at(index);
  return parameter !== undefined && "type" in argument && assignable(aliases, join.widen(argument.type), parameter);
});

const loopLet = (node: Of<"let">, loop: Loop): Comput | undefined => {
  if (node.name !== "_" && isIdentity(node.body, { kind: "name", name: node.name })) {return loop.tails(node.value);}
  const body = loop.tails(node.body);
  return body && { ...node, body };
};
const loopMatch = (node: Of<"match">, loop: Loop): Comput | undefined => {
  const bodies = node.cases.map((matchCase) => loop.tails(matchCase.body));
  if (bodies.every((body) => body === undefined)) {return undefined;}
  return { ...node, cases: node.cases.map((matchCase, index) => ({ ...matchCase, body: bodies.at(index) ?? matchCase.body })) };
};

const loopWith = (node: Of<"with">, loop: Loop): Comput | undefined => {
  const body = unwrapped(node, loop.self);
  return body && loop.tails(body);
};

// The computation with each self call in tail position turned into a jump to the loop, or undefined when it has none.
// A handler's with is a frame of its own, so only a with that merely wraps a self call is looked through.
const loopTails = (node: Comput, loop: Loop): Comput | undefined => {
  if (node.kind === "call") {return isSelfCall(node, loop.self) && loop.accepts(node) ? { kind: "jump", loc: node.loc, name: loopName, arguments: loop.passed(node) } : undefined;}
  if (node.kind === "assertComput") {
    const value = loop.tails(node.value);
    return value && { ...node, value };
  }
  if (node.kind === "let") {return loopLet(node, loop);}
  if (node.kind === "with") {return loopWith(node, loop);}
  return node.kind === "match" ? loopMatch(node, loop) : undefined;
};
// Names above every level the function binds; LTIR names are SSA.
const freshNames = (declaration: Readonly<TypedFunctionDeclaration>): (() => string) => {
  const levels = (JSON.stringify(declaration).match(/"%\d+"/gu) ?? []).map((name) => Number(name.slice("\"%".length, -1)));
  let next = Math.max(-1, ...levels) + 1;
  return () => {
    const name = `%${next}`;
    next += 1;
    return name;
  };
};

// A target fills a context's hole outside LTIR, which erases capture sets, so its call need not pass the join's types.
const hasContext = (self: Self, body: Comput): boolean => tailPositions(body).some((node) => contextSite(node, self) !== undefined);

// The function with its body as a join its self tail calls jump to. The join takes the function's parameter names, so
// The body needs no renaming, and the function's parameters get the entry names, which its types then name.
const joined = (declaration: Readonly<TypedFunctionDeclaration>, joinBody: Comput, scene: { readonly join: JoinTypes; readonly entries: readonly string[]; readonly split: Split }): FunctionDeclaration => {
  const { join, entries, split } = scene;
  const { loc } = declaration;
  const renaming = (count: number): ReadonlyMap<string, string> => new Map(declaration.parameters.slice(0, count).map(({ name }, index): [string, string] => [name, entries[index]]));
  const parameters = declaration.parameters.map((parameter, index) => ({ ...parameter, type: join.parameters[index] }));
  const entry: readonly Parameter[] = declaration.parameters.map((parameter, index) => ({ ...parameter, name: entries[index], type: renamedValues(parameter.type, renaming(index)) }));
  const start: Comput = { kind: "jump", loc, name: loopName, arguments: split.values(entry).map((parameter) => ({ kind: "name", loc, name: parameter.name })) };
  return { ...declaration, parameters: entry, result: renamedValues(declaration.result, renaming(entries.length)), body: { kind: "with", loc, entries: [{ kind: "joinEntry", loc, name: loopName, parameters: split.values(parameters), joinBody }], body: start } };
};

// The self calls in tail position of a function's body, whose arguments give the join's capture sets.
const selfTailCalls = (declaration: Readonly<TypedFunctionDeclaration>, aliases: Aliases): readonly Of<"call">[] => {
  const calls: Of<"call">[] = [];
  const probe: Loop = { self: declaration, aliases, tails: (node) => loopTails(node, probe), accepts: (node) => { calls.push(node); return true; }, passed: (node) => node.arguments };
  probe.tails(declaration.body);
  return calls;
};

// A join takes only values, and its body names a computation parameter of the function where it stands. So a self call may
// Jump when it passes each of those on as it is.
const splitParameters = (declaration: Readonly<TypedFunctionDeclaration>, aliases: Aliases): Split => {
  const { parameters } = declaration;
  const computations = new Set(parameters.flatMap(({ type }, index) => isComputation(aliases, type) ? [index] : []));
  const passed = (argument: Value, index: number): boolean => { const value = strip(argument); return value.kind === "name" && value.name === parameters[index].name; };
  return { computations, values: (items) => items.filter((_item, index) => !computations.has(index)), passesOn: (node) => [...computations].every((index) => passed(node.arguments[index], index)) };
};

const loopDeclaration = (declaration: Readonly<TypedFunctionDeclaration>, aliases: Aliases): FunctionDeclaration => {
  const split = splitParameters(declaration, aliases);
  const fresh = freshNames(declaration);
  const entries = declaration.parameters.map(({ name }, index) => split.computations.has(index) ? name : fresh());
  const join = joinTypes(declaration, selfTailCalls(declaration, aliases).filter((node) => split.passesOn(node)), { aliases, entries });
  const loop: Loop = { self: declaration, aliases, tails: (node) => loopTails(node, loop), accepts: (node) => split.passesOn(node) && jumpable(node, { aliases, join, split }), passed: (node) => split.values(node.arguments) };
  const looped = loop.tails(declaration.body);
  if (looped !== undefined) {return joined(declaration, looped, { join, entries, split });}
  return split.computations.size === 0 && hasContext(declaration, declaration.body) ? joined(declaration, declaration.body, { join: joinTypes(declaration, [], { aliases, entries }), entries, split }) : declaration;
};

/**
 * The context sites of a function whose body this pass made a loop, by their self call, for a target to fill in place.
 * @param {Comput} body The function's body.
 * @param {Self} self The function.
 * @returns {ReadonlyMap<Comput, ContextSite>} The sites, empty when the body is no loop.
 */
const contextSites = (body: Comput, self: Self): ReadonlyMap<Comput, ContextSite> => {
  const entry = body.kind === "with" && body.entries.length === 1 ? body.entries.at(0) : undefined;
  // The join of a function with a computation parameter takes fewer values than its self calls pass.
  if (entry?.kind !== "joinEntry" || entry.name !== loopName || entry.parameters.length !== self.parameters.length) {return new Map();}
  return new Map(tailPositions(entry.joinBody).flatMap((node) => {
    const site = contextSite(node, self);
    return site === undefined ? [] : [[site.call, site] as const];
  }));
};

// One function with its self tail calls turned into a loop, as written.
const loopFunction = (declaration: Readonly<TypedFunctionDeclaration>, aliases: Aliases): FunctionDeclaration => writtenDeclaration(loopDeclaration(declaration, aliases));

/**
 * Turns each function's self tail calls into jumps to a join that holds its body, so both targets run the recursion as a
 * loop in constant stack. A function whose tail builds a cell around a self call gets the join too: the targets fill the
 * cell's hole in the next round (tail recursion modulo cons), since LTIR's values cannot hold a hole.
 * @param {TypedProgram} program The checked program; the types of a call's arguments tell whether it can jump.
 * @returns {Program} The program to check again.
 */
const loopTailCalls = (program: TypedProgram): Program => {
  const aliases: Aliases = new Map(program.declarations.filter((declaration): declaration is TypeDeclaration => declaration.kind === "typeDeclaration").map(({ name, parameters, body }) => [name, { parameters, body }]));
  return { declarations: program.declarations.map((declaration) => declaration.kind === "functionDeclaration" ? loopFunction(declaration, aliases) : declaration) };
};

export { contextSites, lastOf, loopFunction, loopName, loopTailCalls };
export type { ContextSite };
