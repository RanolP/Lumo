import type { Expr, FunctionDeclaration, Program } from "./syntax.ts";
import { renumberValues } from "./scope/renumber.ts";
import { patternNames, renameFreeValue, freeNames as scopeFreeNames } from "./scope/traverse.ts";

const sequenceDrop = (body: Expr, name: string): Expr => ({
  kind: "let",
  name: "_",
  value: { kind: "drop", value: { kind: "name", name, loc: body.loc }, loc: body.loc },
  body,
  loc: body.loc,
});

const freeNames = (expression: Expr, globals: ReadonlySet<string>, bound: ReadonlySet<string> = new Set<string>()): Set<string> => new Set(scopeFreeNames(expression, { values: bound }).values.filter((name) => !globals.has(name)));

const manage = (expression: Expr, names: readonly string[], fresh: () => string): Expr => {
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

const addAbortCleanup = (expression: Expr, names: readonly string[], globals: ReadonlySet<string>): Expr => {
  const visit = (current: Expr, state: Set<string>): Expr => {
    const consume = (name: string): void => { state.delete(name); };
    const owed = (): string[] => [...state];
    switch (current.kind) {
      case "name": { consume(current.name); return current;
      }
      case "tag": { return current;
      }
      case "tuple": { return { ...current, items: current.items.map((item) => visit(item, state)) };
      }
      case "thunk": case "function": {
        const parameters = current.kind === "function" ? current.parameters.map(({ name }) => name) : [];
        const captures = [...freeNames(current.body, globals, new Set(parameters))].filter((name) => state.has(name));
        for (const name of captures) {consume(name);}
        const body = visit(current.body, new Set([...parameters, ...captures].filter((name) => name !== "_")));
        return { ...current, body };
      }
      case "roll": case "unroll": case "return": case "drop": case "assert": {
        return { ...current, value: visit(current.value, state) };
      }
      case "force": {
        const value = visit(current.value, state);
        return { ...current, value, abortOwed: current.mayAbort ? owed() : undefined };
      }
      case "dup": { return current;
      }
      case "call": {
        const callee = visit(current.callee, state);
        const arguments_ = current.arguments.map((argument) => visit(argument, state));
        return { ...current, callee, arguments: arguments_, abortOwed: current.mayAbort ? owed() : undefined };
      }
      case "perform": {
        const arguments_ = current.arguments.map((argument) => visit(argument, state));
        return { ...current, arguments: arguments_, abortOwed: current.mayAbort ? owed() : undefined };
      }
      case "bundleAccess": { return { ...current, bundle: visit(current.bundle, state) };
      }
      case "bundle": { return { ...current, entries: current.entries.map((entry) => ({ ...entry, value: visit(entry.value, state) })) };
      }
      case "handler": { return { ...current, capabilities: current.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: visit(entry.value, state) })) })) };
      }
      case "let": {
        const value = visit(current.value, state);
        if (current.name === "_") {return { ...current, value, body: visit(current.body, state) };}
        state.add(current.name);
        const body = visit(current.body, state);
        state.delete(current.name);
        return { ...current, value, body };
      }
      case "match": {
        const value = visit(current.value, state);
        let result: Set<string> | undefined;
        const cases = current.cases.map((matchCase) => {
          const branch = new Set(state);
          const bound = patternNames(matchCase.pattern).filter((name) => name !== "_");
          for (const name of bound) {branch.add(name);}
          const body = visit(matchCase.body, branch);
          for (const name of bound) {branch.delete(name);}
          result ??= branch;
          return { ...matchCase, body };
        });
        if (result !== undefined) {
          state.clear();
          for (const name of result) {state.add(name);}
        }
        return { ...current, value, cases };
      }
      case "join": {
        const parameters = current.parameters.map(({ name }) => name).filter((name) => name !== "_");
        const joinBody = visit(current.joinBody, new Set(parameters));
        return { ...current, joinBody, body: visit(current.body, state) };
      }
      case "jump": { return { ...current, arguments: current.arguments.map((argument) => visit(argument, state)) };
      }
      case "with": { return { ...current, handler: visit(current.handler, state), body: visit(current.body, state) };
      }
      case "abort": {
        const value = visit(current.value, state);
        let body: Expr = { ...current, value };
        const drops = owed();
        for (const name of drops.reverse()) {body = sequenceDrop(body, name);}
        state.clear();
        return body;
      }
    }
  };
  return visit(expression, new Set(names.filter((name) => name !== "_")));
};

export const lower = (program: Program): Program => {
  const globals = new Set(program.declarations.filter((declaration): declaration is FunctionDeclaration => declaration.kind === "functionDeclaration").map(({ name }) => name));
  let nextLevel = 0;
  const fresh = (): string => `%${nextLevel++}`;
  const lowerExpression = (expression: Expr, bound: ReadonlySet<string>): Expr => {
    switch (expression.kind) {
      case "name": case "tag": { return expression;}
      case "roll": case "unroll": case "force": case "return": case "assert": case "abort": { return { ...expression, value: lowerExpression(expression.value, bound) };}
      case "dup": case "drop": { throw new Error(`${expression.loc.line}:${expression.loc.column}: ${expression.kind} is not part of LMIR`);}
      case "tuple": { return { ...expression, items: expression.items.map((item) => lowerExpression(item, bound)) };
      }
      case "call": { return { ...expression, callee: lowerExpression(expression.callee, bound), arguments: expression.arguments.map((argument) => lowerExpression(argument, bound)) };
      }
      case "perform": case "jump": { return { ...expression, arguments: expression.arguments.map((argument) => lowerExpression(argument, bound)) };}
      case "bundleAccess": { return { ...expression, bundle: lowerExpression(expression.bundle, bound) };
      }
      case "bundle": { return { ...expression, entries: expression.entries.map((entry) => ({ ...entry, value: lowerExpression(entry.value, bound) })) };
      }
      case "handler": { return { ...expression, capabilities: expression.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: lowerExpression(entry.value, bound) })) })) };
      }
      case "thunk": {
        const captures = [...freeNames(expression.body, globals)].filter((name) => bound.has(name));
        return { ...expression, body: manage(lowerExpression(expression.body, new Set([...bound, ...captures])), captures, fresh) };
      }
      case "function": {
        const parameters = expression.parameters.map(({ name }) => name);
        const captures = [...freeNames(expression.body, globals, new Set(parameters))].filter((name) => bound.has(name));
        const nested = new Set([...bound, ...parameters, ...captures]);
        return { ...expression, body: manage(lowerExpression(expression.body, nested), [...parameters, ...captures], fresh) };
      }
      case "let": {
        const value = lowerExpression(expression.value, bound);
        const nested = new Set(bound);
        if (expression.name !== "_") {nested.add(expression.name);}
        const body = lowerExpression(expression.body, nested);
        return { ...expression, value, body: expression.name === "_" ? body : manage(body, [expression.name], fresh) };
      }
      case "match": { return {
        ...expression,
        value: lowerExpression(expression.value, bound),
        cases: expression.cases.map((matchCase) => {
          const names = patternNames(matchCase.pattern);
          return { ...matchCase, body: manage(lowerExpression(matchCase.body, new Set([...bound, ...names])), names, fresh) };
        }),
      };
      }
      case "join": {
        const parameters = expression.parameters.map(({ name }) => name);
        return {
          ...expression,
          joinBody: manage(lowerExpression(expression.joinBody, new Set([...bound, ...parameters])), parameters, fresh),
          body: lowerExpression(expression.body, bound),
        };
      }
      case "with": { return { ...expression, handler: lowerExpression(expression.handler, bound), body: lowerExpression(expression.body, bound) };
      }
    }
  };
  return {
    declarations: program.declarations.map((declaration) => {
      if (declaration.kind !== "functionDeclaration") {return declaration;}
      const renamed = renumberValues(declaration);
      nextLevel = renamed.nextLevel;
      const names = renamed.declaration.parameters.map(({ name }) => name);
      const body = manage(lowerExpression(renamed.declaration.body, new Set(names)), names, fresh);
      return { ...renamed.declaration, body: addAbortCleanup(body, names, globals) };
    }),
  };
};
