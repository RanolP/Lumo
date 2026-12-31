import type { Cases, Comput, FunctionDeclaration, Parameter, Program, TypeDeclaration, Value, WithEntry } from "#src/syntax.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { freeNames, liftJoinCaptures, manage, orderCopies } from "#src/lowering/join-captures.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { dispatch } from "#src/syntax.ts";
import { dropBeforeAbort } from "#src/lowering/abort-cleanup.ts";
import { isComputation } from "#src/types/normalize.ts";
import { patternNames } from "#src/scope/traverse.ts";
import { renumberValues } from "#src/scope/renumber.ts";
import { unreachable } from "#src/diagnostic.ts";
import { writtenDeclaration } from "#src/typing/written.ts";

// The locals bound around a node, the only names a closure inside it can capture.
type Bound = Readonly<ReadonlySet<string>>;
// One function declaration's lowering: its globals, its fresh-name supply, and the two mutually recursive lowerings.
interface Lowering {
  readonly globals: Readonly<ReadonlySet<string>>;
  readonly aliases: Aliases;
  readonly fresh: () => string;
  readonly value: (value: Value, bound: Bound) => Value;
  readonly comput: (expression: Comput, bound: Bound) => Comput;
}
type Lower = (bound: Bound, lowering: Lowering) => Comput;
type Of<Kind extends Comput["kind"]> = Extract<Comput, { kind: Kind }>;

const lowerValue = (value: Value, bound: Bound, lowering: Lowering): Value => {
  switch (value.kind) {
    case "name": case "tag": { return value;}
    case "roll": case "unroll": case "assertValue": { return { ...value, value: lowering.value(value.value, bound) };}
    case "tuple": { return { ...value, items: value.items.map((item) => lowering.value(item, bound)) };
    }
    case "thunk": {
      const captures = [...freeNames(value.body, lowering.globals)].filter((name) => bound.has(name));
      return { ...value, body: manage(lowering.comput(value.body, new Set([...bound, ...captures])), captures, lowering.fresh) };
    }
    default: { return unreachable(value); }
  }
};

const lowerValueSlot = (expression: Of<"force" | "return" | "abort">): Lower => (bound, lowering) => ({ ...expression, value: lowering.value(expression.value, bound) });
const lowerArguments = (expression: Of<"perform" | "jump">): Lower => (bound, lowering) => ({ ...expression, arguments: expression.arguments.map((argument) => lowering.value(argument, bound)) });
const notLmir = (expression: Of<"dup" | "drop">): Lower => () => {
  throw new Error(`${expression.loc.line}:${expression.loc.column}: ${expression.kind} is not part of LMIR`);
};

// A computation parameter is not a linear value: the callee may call it any number of times and it never escapes, so it takes no dup or drop.
const valueNames = (parameters: readonly Parameter[], lowering: Lowering): string[] => parameters.filter(({ type }) => !isComputation(lowering.aliases, type)).map(({ name }) => name);

const lowerFunction = (expression: Of<"function">): Lower => (bound, lowering) => {
  const parameters = expression.parameters.map(({ name }) => name);
  const owned = valueNames(expression.parameters, lowering);
  const captures = [...freeNames(expression.body, lowering.globals, new Set(parameters))].filter((name) => bound.has(name));
  const nested = new Set([...bound, ...parameters, ...captures]);
  return { ...expression, body: manage(lowering.comput(expression.body, nested), [...owned, ...captures], lowering.fresh) };
};

const lowerLet = (expression: Of<"let">): Lower => (bound, lowering) => {
  // `_` names nothing, and its value is owned all the same: a name of its own gives it a drop.
  const name = expression.name === "_" ? lowering.fresh() : expression.name;
  const value = lowering.comput(expression.value, bound);
  const body = lowering.comput(expression.body, new Set([...bound, name]));
  return { ...expression, name, value, body: manage(body, [name], lowering.fresh) };
};

const lowerMatch = (expression: Of<"match">): Lower => (bound, lowering) => ({
  ...expression,
  value: lowering.value(expression.value, bound),
  cases: expression.cases.map((matchCase) => {
    const names = patternNames(matchCase.pattern);
    return { ...matchCase, body: manage(lowering.comput(matchCase.body, new Set([...bound, ...names])), names, lowering.fresh) };
  }),
});

const lowerEntry = (entry: WithEntry, bound: Bound, lowering: Lowering): WithEntry => {
  if (entry.kind === "handlerEntry") {return { ...entry, handler: lowering.comput(entry.handler, bound) };}
  const parameters = entry.parameters.map(({ name }) => name);
  return { ...entry, joinBody: manage(lowering.comput(entry.joinBody, new Set([...bound, ...parameters])), valueNames(entry.parameters, lowering), lowering.fresh) };
};

const lowerWith = (expression: Of<"with">): Lower => (bound, lowering) => {
  const lifted = liftJoinCaptures(expression, { globals: lowering.globals, bound, fresh: lowering.fresh, computation: (type) => isComputation(lowering.aliases, type) });
  return { ...lifted, entries: lifted.entries.map((entry) => lowerEntry(entry, bound, lowering)), body: lowering.comput(lifted.body, bound) };
};

const lowerCases: Cases<Comput, Lower> = {
  force: lowerValueSlot,
  return: lowerValueSlot,
  abort: lowerValueSlot,
  assertComput: (expression) => (bound, lowering) => ({ ...expression, value: lowering.comput(expression.value, bound) }),
  dup: notLmir,
  drop: notLmir,
  call: (expression) => (bound, lowering) => {
    const callee = expression.callee.kind === "name" ? expression.callee : lowering.comput(expression.callee, bound);
    return { ...expression, callee, arguments: expression.arguments.map((argument) => lowering.value(argument, bound)) };
  },
  perform: lowerArguments,
  jump: lowerArguments,
  bundleAccess: (expression) => (bound, lowering) => ({ ...expression, bundle: lowering.comput(expression.bundle, bound) }),
  bundle: (expression) => (bound, lowering) => ({ ...expression, entries: expression.entries.map((entry) => ({ ...entry, value: lowering.comput(entry.value, bound) })) }),
  handler: (expression) => (bound, lowering) => ({ ...expression, capabilities: expression.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: lowering.comput(entry.value, bound) })) })) }),
  function: lowerFunction,
  let: lowerLet,
  match: lowerMatch,
  with: lowerWith,
};

// Fresh names continue above the levels renumbering used, so copies never collide with a binder.
// One function lowered to LTIR, given the program's globals, of which only those the function names matter, and its type
// Aliases.
export const lowerDeclaration = (declaration: TypedFunctionDeclaration, globals: Readonly<ReadonlySet<string>>, aliases: Aliases): FunctionDeclaration => {
  const renamed = renumberValues(writtenDeclaration(declaration));
  let { nextLevel } = renamed;
  const fresh = (): string => {
    const name = `%${nextLevel}`;
    nextLevel += 1;
    return name;
  };
  const lowering: Lowering = { globals, aliases, fresh, value: (value, bound) => lowerValue(value, bound, lowering), comput: (expression, bound) => dispatch(expression, lowerCases)(bound, lowering) };
  const names = renamed.declaration.parameters.map(({ name }) => name);
  const owned = valueNames(renamed.declaration.parameters, lowering);
  const managed = manage(lowering.comput(renamed.declaration.body, new Set(names)), owned, fresh);
  // LTIR has no inline attribute: the optimizer has read it.
  const { inline: _read, ...kept } = renamed.declaration;
  return { ...kept, body: dropBeforeAbort(orderCopies(managed), owned, globals) };
};

export const lower = (program: TypedProgram): Program => {
  const globals = new Set(program.declarations.filter((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration").map(({ name }) => name));
  const aliases: Aliases = new Map(program.declarations.filter((declaration): declaration is TypeDeclaration => declaration.kind === "typeDeclaration").map(({ name, parameters, body }) => [name, { parameters, body }]));
  return { declarations: program.declarations.map((declaration) => declaration.kind === "functionDeclaration" ? lowerDeclaration(declaration, globals, aliases) : declaration) };
};
