import type { Expr } from "#src/syntax.ts";
import { renameFreeValue, freeNames as scopeFreeNames } from "#src/scope/traverse.ts";

export const sequenceDrop = (body: Expr, name: string): Expr => ({
  kind: "let",
  name: "_",
  value: { kind: "drop", value: { kind: "name", name, loc: body.loc }, loc: body.loc },
  body,
  loc: body.loc,
});

export const freeNames = (expression: Expr, globals: ReadonlySet<string>, bound: ReadonlySet<string> = new Set<string>()): Set<string> => new Set(scopeFreeNames(expression, { values: bound }).values.filter((name) => !globals.has(name)));

export const manage = (expression: Expr, names: readonly string[], fresh: () => string): Expr => {
  const count = (current: Expr, name: string): number => {
    const sum = (items: readonly Expr[]): number => items.reduce((total, item) => total + count(item, name), 0);
    switch (current.kind) {
      case "name": { return current.name === name ? 1 : 0;
      }
      case "tag": case "dup": { return 0;}
      case "thunk": case "function": { return freeNames(current.body, new Set(), new Set(current.kind === "function" ? current.parameters.map((parameter) => parameter.name) : [])).has(name) ? 1 : 0;}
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
  const duplicate = (current: Expr, name: string, replace: (copy: string) => Expr): Expr => {
    const copy = fresh();
    return { kind: "let", name: copy, value: { kind: "dup", value: { kind: "name", name, loc: current.loc }, loc: current.loc }, body: replace(copy), loc: current.loc };
  };
  const transform = (current: Expr, name: string, after: number): Expr => {
    const list = (items: readonly Expr[]): Expr[] => items.map((item, index) => transform(item, name, after + items.slice(index + 1).reduce((total, later) => total + count(later, name), 0)));
    switch (current.kind) {
      case "name": { return current.name === name && after > 0 ? duplicate(current, name, (copy) => ({ ...current, name: copy })) : current;
      }
      case "tag": case "dup": { return current;}
      case "thunk": case "function": {
        const parameters = current.kind === "function" ? current.parameters.map((parameter) => parameter.name) : [];
        if (!freeNames(current.body, new Set(), new Set(parameters)).has(name) || after === 0) {return current;}
        return duplicate(current, name, (copy) => ({ ...current, body: renameFreeValue(current.body, name, copy) }));
      }
      case "roll": case "unroll": case "force": case "return": case "drop": case "assert": case "abort": { return { ...current, value: transform(current.value, name, after) };}
      case "tuple": { return { ...current, items: list(current.items) };
      }
      case "call": {
        const items = list([current.callee, ...current.arguments]);
        return { ...current, callee: items[0] ?? current.callee, arguments: items.slice(1) };
      }
      case "perform": case "jump": { return { ...current, arguments: list(current.arguments) };}
      case "bundleAccess": { return { ...current, bundle: transform(current.bundle, name, after) };
      }
      case "bundle": {
        const values = list(current.entries.map((entry) => entry.value));
        return { ...current, entries: current.entries.map((entry, index) => ({ ...entry, value: values[index] ?? entry.value })) };
      }
      case "handler": {
        const entries = current.capabilities.flatMap((capability) => capability.entries);
        const values = list(entries.map((entry) => entry.value));
        let index = 0;
        return { ...current, capabilities: current.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: values[index++] ?? entry.value })) })) };
      }
      case "let": { return { ...current, value: transform(current.value, name, after + count(current.body, name)), body: transform(current.body, name, after) };
      }
      case "match": {
        const branchMaximum = Math.max(0, ...current.cases.map((matchCase) => count(matchCase.body, name)));
        return {
          ...current,
          value: transform(current.value, name, after + branchMaximum),
          cases: current.cases.map((matchCase) => {
            const uses = count(matchCase.body, name);
            const body = uses === 0 && after === 0 && branchMaximum > 0 ? sequenceDrop(matchCase.body, name) : transform(matchCase.body, name, after);
            return { ...matchCase, body };
          }),
        };
      }
      case "join": { return { ...current, joinBody: transform(current.joinBody, name, after + count(current.body, name)), body: transform(current.body, name, after) };
      }
      case "with": { return { ...current, handler: transform(current.handler, name, after + count(current.body, name)), body: transform(current.body, name, after) };
      }
    }
  };
  let result = expression;
  for (const name of names.filter((name) => name !== "_")) {result = count(result, name) === 0 ? sequenceDrop(result, name) : transform(result, name, 0);}
  return result;
};
