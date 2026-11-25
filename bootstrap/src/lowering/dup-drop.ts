import type { Comput, Loc, Value } from "#src/syntax.ts";
import type { Mapper } from "#src/scope/traverse.ts";
import { mapComputChildren, mapValueChildren, renameFreeValue, freeNames as scopeFreeNames } from "#src/scope/traverse.ts";

interface Copy { readonly copy: string; readonly loc: Loc }

const capturedBy = (current: Extract<Value | Comput, { kind: "thunk" | "function" }>, name: string): boolean =>
  scopeFreeNames(current.body, { values: current.kind === "function" ? current.parameters.map((parameter) => parameter.name) : [] }).values.includes(name);

const count = (current: Value | Comput, name: string): number => {
  const sum = (items: readonly (Value | Comput)[]): number => items.reduce((total, item) => total + count(item, name), 0);
  switch (current.kind) {
    case "name": { return current.name === name ? 1 : 0;
    }
    case "tag": case "dup": { return 0;}
    case "thunk": case "function": { return capturedBy(current, name) ? 1 : 0;}
    case "roll": case "unroll": case "force": case "return": case "drop": case "assertValue": case "assertComput": case "abort": { return count(current.value, name);}
    case "tuple": { return sum(current.items);
    }
    case "call": { return count(current.callee, name) + sum(current.arguments);
    }
    case "perform": case "jump": { return sum(current.arguments);}
    case "bundleAccess": { return count(current.bundle, name);
    }
    case "bundle": { return sum(current.entries.map((entry) => entry.value));
    }
    case "handler": { return sum(current.capabilities.flatMap((capability) => capability.entries.map((entry) => entry.value)));
    }
    case "let": { return count(current.value, name) + count(current.body, name);
    }
    case "match": { return count(current.value, name) + Math.max(0, ...current.cases.map((matchCase) => count(matchCase.body, name)));
    }
    case "join": { return count(current.joinBody, name) + count(current.body, name);
    }
    case "with": { return count(current.handler, name) + count(current.body, name);
    }
  }
};

const dupLet = (name: string, copy: string, loc: Loc, body: Comput): Comput => ({ kind: "let", name: copy, value: { kind: "dup", value: { kind: "name", name, loc }, loc }, body, loc });

const list = <Item extends Value | Comput>(items: readonly Item[], name: string, after: number, each: (item: Item, itemAfter: number) => Item): Item[] =>
  items.map((item, index) => each(item, after + items.slice(index + 1).reduce((total, later) => total + count(later, name), 0)));

const bindCopies = (name: string, copies: readonly Copy[], node: Comput): Comput => {
  let result = node;
  for (const { copy, loc } of copies.toReversed()) {result = dupLet(name, copy, loc, result);}
  return result;
};

type CopyLet = Extract<Comput, { kind: "let" }> & { readonly value: Extract<Comput, { kind: "dup" }> };
const isCopyLet = (node: Comput): node is CopyLet => node.kind === "let" && node.value.kind === "dup";
const compareLoc = (left: Loc, right: Loc): number => left.line - right.line || left.column - right.column;

export const freeNames = (expression: Value | Comput, globals: ReadonlySet<string>, bound: ReadonlySet<string> = new Set<string>()): Set<string> => new Set(scopeFreeNames(expression, { values: bound }).values.filter((name) => !globals.has(name)));

export const sequenceDrop = (body: Comput, name: string): Comput => ({
  kind: "let",
  name: "_",
  value: { kind: "drop", value: { kind: "name", name, loc: body.loc }, loc: body.loc },
  body,
  loc: body.loc,
});

// A let is a computation, so copies made inside a value are bound by the nearest enclosing computation, before it runs.
export const manage = (expression: Comput, names: readonly string[], fresh: () => string): Comput => {
  const transformValue = (current: Value, name: string, after: number, copies: Copy[]): Value => {
    switch (current.kind) {
      case "name": {
        if (current.name !== name || after === 0) {return current;}
        const copy = fresh();
        copies.push({ copy, loc: current.loc });
        return { ...current, name: copy };
      }
      case "tag": { return current;}
      case "thunk": {
        if (after === 0 || !capturedBy(current, name)) {return current;}
        const copy = fresh();
        copies.push({ copy, loc: current.loc });
        return { ...current, body: renameFreeValue(current.body, name, copy) };
      }
      case "roll": case "unroll": case "assertValue": { return { ...current, value: transformValue(current.value, name, after, copies) };}
      case "tuple": { return { ...current, items: list(current.items, name, after, (item, itemAfter) => transformValue(item, name, itemAfter, copies)) };
      }
    }
  };
  const transform = (current: Comput, name: string, after: number): Comput => {
    const copies: Copy[] = [];
    const value = (child: Value, childAfter: number): Value => transformValue(child, name, childAfter, copies);
    const computation = (child: Comput, childAfter: number): Comput => transform(child, name, childAfter);
    const node = ((): Comput => {
      switch (current.kind) {
        case "dup": { return current;}
        case "function": {
          if (!capturedBy(current, name) || after === 0) {return current;}
          const copy = fresh();
          return dupLet(name, copy, current.loc, { ...current, body: renameFreeValue(current.body, name, copy) });
        }
        case "force": case "return": case "drop": case "abort": { return { ...current, value: value(current.value, after) };}
        case "assertComput": { return { ...current, value: computation(current.value, after) };}
        case "call": {
          // A name callee is a global function, never a managed local.
          const callee = current.callee.kind === "name" ? current.callee : computation(current.callee, after + current.arguments.reduce((total, argument) => total + count(argument, name), 0));
          return { ...current, callee, arguments: list(current.arguments, name, after, value) };
        }
        case "perform": case "jump": { return { ...current, arguments: list(current.arguments, name, after, value) };}
        case "bundleAccess": { return { ...current, bundle: computation(current.bundle, after) };
        }
        case "bundle": {
          const values = list(current.entries.map((entry) => entry.value), name, after, computation);
          return { ...current, entries: current.entries.map((entry, index) => ({ ...entry, value: values[index] ?? entry.value })) };
        }
        case "handler": {
          const entries = current.capabilities.flatMap((capability) => capability.entries);
          const values = list(entries.map((entry) => entry.value), name, after, computation);
          let index = 0;
          return { ...current, capabilities: current.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: values[index++] ?? entry.value })) })) };
        }
        case "let": { return { ...current, value: computation(current.value, after + count(current.body, name)), body: computation(current.body, after) };
        }
        case "match": {
          const branchMaximum = Math.max(0, ...current.cases.map((matchCase) => count(matchCase.body, name)));
          return {
            ...current,
            value: value(current.value, after + branchMaximum),
            cases: current.cases.map((matchCase) => {
              const uses = count(matchCase.body, name);
              const body = uses === 0 && after === 0 && branchMaximum > 0 ? sequenceDrop(matchCase.body, name) : computation(matchCase.body, after);
              return { ...matchCase, body };
            }),
          };
        }
        case "join": { return { ...current, joinBody: computation(current.joinBody, after + count(current.body, name)), body: computation(current.body, after) };
        }
        case "with": { return { ...current, handler: computation(current.handler, after + count(current.body, name)), body: computation(current.body, after) };
        }
      }
    })();
    return bindCopies(name, copies, node);
  };
  let result = expression;
  for (const name of names.filter((name) => name !== "_")) {result = count(result, name) === 0 ? sequenceDrop(result, name) : transform(result, name, 0);}
  return result;
};

// The manage pass hoists one name's copies per pass, so a run of copies above one computation comes out grouped by name.
// Order each run by use site, the order its value slots evaluated the copies in before they were hoisted.
export const orderCopies = (expression: Comput): Comput => {
  const order = (node: Comput): Comput => {
    const mapper: Mapper = { value: ({ node: child }) => mapValueChildren(child, mapper), comput: ({ node: child }) => order(child) };
    if (!isCopyLet(node)) {return mapComputChildren(node, mapper);}
    const run: CopyLet[] = [];
    let rest: Comput = node;
    while (isCopyLet(rest)) {
      run.push(rest);
      rest = rest.body;
    }
    const copies = new Set(run.map((link) => link.name));
    const independent = run.every((link) => link.value.value.kind !== "name" || !copies.has(link.value.value.name));
    const ordered = independent ? run.toSorted((left, right) => compareLoc(left.loc, right.loc)) : run;
    let result = order(rest);
    for (const link of ordered.toReversed()) {result = { ...link, body: result };}
    return result;
  };
  return order(expression);
};
