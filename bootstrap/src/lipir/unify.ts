import type { Expr, LipirFunction, Program, Stmt } from "#src/lipir/syntax.ts";
import { exprWith, keepName, keepType, stmtWith } from "#src/lipir/rewrite.ts";
import type { BlockRewrite } from "#src/lipir/rewrite.ts";
import { substitute } from "#src/lipir/types.ts";

// Functions with the same code become one (lipir.typ 같은 함수). Projection lifts a clause of an impl once for every place
// That needs the impl, and static linking makes a copy for each cap a function is given, so many functions differ in
// Nothing but the names of their variables. Two functions are the same when their code is, and each function one of them
// Names is the same as the one the other names there: the coarsest such partition, so functions that call each other
// Are compared as a whole.

// A function's code with its variables numbered in the order they come and the functions it names left out, and those.
interface Shape { readonly code: string; readonly names: readonly string[] }

const shapeOf = (item: Readonly<LipirFunction>): Shape => {
  const [numbers, names] = [new Map<string, string>(), [] as string[]];
  const name = (written: string): string => {
    const known = numbers.get(written) ?? `%${numbers.size}`;
    numbers.set(written, known);
    return known;
  };
  const by = new Map(item.typeParameters.map((parameter, index) => [parameter, { kind: "var", name: `$${index}` } as const]));
  const to: BlockRewrite = {
    name,
    type: (type) => substitute(type, by),
    expr: (expr): Expr => {
      if (expr.kind === "call") {names.push(expr.callee);}
      if (expr.kind === "closure") {names.push(expr.code);}
      const made = exprWith(expr, to);
      if (made.kind === "call") {return { ...made, callee: "" };}
      return made.kind === "closure" ? { ...made, code: "" } : made;
    },
    block: (stmts) => stmts.map((stmt) => stmtWith(stmt, to)),
  };
  const binder = <Part extends { readonly name: string; readonly type: LipirFunction["result"] }>(part: Part): Part => ({ ...part, name: name(part.name), type: to.type(part.type) });
  const code = JSON.stringify([item.typeParameters.length, item.environment?.map((part) => binder(part)), binder(item.evidence), item.parameters.map((part) => binder(part)), to.type(item.result), item.aborts, to.block(item.body)]);
  return { code, names };
};

// The number of the class of each function, from a key that is the same for functions still taken to be one.
const classes = (functions: readonly LipirFunction[], keyOf: (item: LipirFunction) => string): ReadonlyMap<string, number> => {
  const numbers = new Map<string, number>();
  return new Map(functions.map((item) => {
    const key = keyOf(item);
    const number = numbers.get(key) ?? numbers.size;
    numbers.set(key, number);
    return [item.name, number] as const;
  }));
};

// Every function with the same code starts in one class, and a class splits until its functions name the same classes.
const partition = (functions: readonly LipirFunction[]): ReadonlyMap<string, number> => {
  const shapes = new Map(functions.map((item) => [item.name, shapeOf(item)] as const));
  let known = classes(functions, ({ name }) => shapes.get(name)?.code ?? "");
  for (let count = 0; count < new Set(known.values()).size;) {
    const before = known;
    count = new Set(before.values()).size;
    known = classes(functions, ({ name }) => [name, ...shapes.get(name)?.names ?? []].map((each) => before.get(each)).join(","));
  }
  return known;
};

const renamed = (item: Readonly<LipirFunction>, nameOf: (name: string) => string): LipirFunction => {
  const to: BlockRewrite = {
    name: keepName, type: keepType,
    expr: (expr): Expr => {
      const made = exprWith(expr, to);
      if (made.kind === "call") {return { ...made, callee: nameOf(made.callee) };}
      return made.kind === "closure" ? { ...made, code: nameOf(made.code) } : made;
    },
    block: (stmts): readonly Stmt[] => stmts.map((stmt) => stmtWith(stmt, to)),
  };
  return { ...item, body: to.block(item.body) };
};

/**
 * A program in which the functions with the same code are one. A function the host calls stays, under its own name.
 * @param {Program} program The program.
 * @returns {Program} The program with one function of each code.
 */
export const unify = (program: Readonly<Program>): Program => {
  const known = partition(program.functions);
  const first = new Map(program.functions.toReversed().map(({ name }) => [known.get(name), name] as const));
  const nameOf = (name: string): string => first.get(known.get(name)) ?? name;
  const exported = new Set(program.exports.values());
  return { ...program, functions: program.functions.filter(({ name }) => exported.has(name) || nameOf(name) === name).map((item) => renamed(item, nameOf)) };
};
