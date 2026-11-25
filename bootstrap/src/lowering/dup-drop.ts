import type { Expr, Loc } from "#src/syntax.ts";
import { sortOf } from "#src/syntax.ts";
import { renameFreeValue, freeNames as scopeFreeNames } from "#src/scope/traverse.ts";

interface Copy { readonly copy: string; readonly loc: Loc }

const capturedBy = (current: Extract<Expr, { kind: "thunk" | "function" }>, name: string): boolean =>
  scopeFreeNames(current.body, { values: current.kind === "function" ? current.parameters.map((parameter) => parameter.name) : [] }).values.includes(name);

const count = (current: Expr, name: string): number => {
  const sum = (items: readonly Expr[]): number => items.reduce((total, item) => total + count(item, name), 0);
  switch (current.kind) {
    case "name": { return current.name === name ? 1 : 0;
    }
    case "tag": case "dup": { return 0;}
    case "thunk": case "function": { return capturedBy(current, name) ? 1 : 0;}
    case "roll": case "unroll": case "force": case "return": case "drop": case "assert": case "abort": { return count(current.value, name);}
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

const dupLet = (name: string, copy: string, loc: Loc, body: Expr): Expr => ({ kind: "let", name: copy, value: { kind: "dup", value: { kind: "name", name, loc }, loc }, body, loc });

const list = (items: readonly Expr[], name: string, after: number, each: (item: Expr, itemAfter: number) => Expr): Expr[] =>
  items.map((item, index) => each(item, after + items.slice(index + 1).reduce((total, later) => total + count(later, name), 0)));

const bindCopies = (name: string, copies: readonly Copy[], node: Expr): Expr => {
  let result = node;
  for (const { copy, loc } of copies.toReversed()) {result = dupLet(name, copy, loc, result);}
  return result;
};

export const freeNames = (expression: Expr, globals: ReadonlySet<string>, bound: ReadonlySet<string> = new Set<string>()): Set<string> => new Set(scopeFreeNames(expression, { values: bound }).values.filter((name) => !globals.has(name)));

export const sequenceDrop = (body: Expr, name: string): Expr => ({
  kind: "let",
  name: "_",
  value: { kind: "drop", value: { kind: "name", name, loc: body.loc }, loc: body.loc },
  body,
  loc: body.loc,
});

// A let is a computation, so copies made inside a value are bound by the nearest enclosing computation, before it runs.
export const manage = (expression: Expr, names: readonly string[], fresh: () => string): Expr => {
  const transformValue = (current: Expr, name: string, after: number, copies: Copy[]): Expr => {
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
      case "roll": case "unroll": case "assert": { return { ...current, value: transformValue(current.value, name, after, copies) };}
      case "tuple": { return { ...current, items: list(current.items, name, after, (item, itemAfter) => transformValue(item, name, itemAfter, copies)) };
      }
      case "force": case "return": case "dup": case "drop": case "call": case "bundleAccess": case "bundle": case "function":
      case "perform": case "let": case "match": case "join": case "jump": case "handler": case "with": case "abort": { throw new Error(`internal error: ${current.kind} is not a value`); }
    }
  };
  const transform = (current: Expr, name: string, after: number): Expr => {
    const copies: Copy[] = [];
    const value = (child: Expr, childAfter: number): Expr => transformValue(child, name, childAfter, copies);
    const either = (child: Expr, childAfter: number): Expr => sortOf(child) === "value" ? value(child, childAfter) : transform(child, name, childAfter);
    const computation = (child: Expr, childAfter: number): Expr => transform(child, name, childAfter);
    const node = ((): Expr => {
      switch (current.kind) {
        case "name": case "tag": case "tuple": case "thunk": case "roll": case "unroll": { throw new Error(`internal error: ${current.kind} is not a computation`); }
        case "dup": { return current;}
        case "function": {
          if (!capturedBy(current, name) || after === 0) {return current;}
          const copy = fresh();
          return dupLet(name, copy, current.loc, { ...current, body: renameFreeValue(current.body, name, copy) });
        }
        case "force": case "return": case "drop": case "abort": { return { ...current, value: value(current.value, after) };}
        case "assert": { return { ...current, value: computation(current.value, after) };}
        case "call": {
          const items = list([current.callee, ...current.arguments], name, after, either);
          return { ...current, callee: items[0] ?? current.callee, arguments: items.slice(1) };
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
