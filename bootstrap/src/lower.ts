import type * as Syntax from "./syntax.ts";

const patternNames = (pattern: Syntax.Pattern): string[] => {
  if (pattern.kind === "capturePattern") return [pattern.name];
  if (pattern.kind === "tagPattern") return [];
  return pattern.items.flatMap(patternNames);
};

const sequenceDrop = (body: Syntax.Expr, name: string): Syntax.Expr => ({
  kind: "let",
  name: "_",
  value: { kind: "drop", value: { kind: "name", name, loc: body.loc }, loc: body.loc },
  body,
  loc: body.loc,
});

const freeNames = (expression: Syntax.Expr, globals: Set<string>, bound = new Set<string>()): Set<string> => {
  const merge = (...sets: Set<string>[]): Set<string> => new Set(sets.flatMap((set) => [...set]));
  const visit = (current: Syntax.Expr, local: Set<string>): Set<string> => {
    switch (current.kind) {
      case "name": return globals.has(current.name) || local.has(current.name) ? new Set() : new Set([current.name]);
      case "tag": return new Set();
      case "tuple": return merge(...current.items.map((item) => visit(item, local)));
      case "thunk": return visit(current.body, local);
      case "roll": case "unroll": case "force": case "return": case "dup": case "drop": case "assert": case "abort":
        return visit(current.value, local);
      case "call": return merge(visit(current.callee, local), ...current.arguments.map((argument) => visit(argument, local)));
      case "bundleAccess": return visit(current.bundle, local);
      case "bundle": return merge(...current.entries.map((entry) => visit(entry.value, local)));
      case "function": return visit(current.body, new Set([...local, ...current.parameters.map(({ name }) => name)]));
      case "perform": case "jump": return merge(...current.arguments.map((argument) => visit(argument, local)));
      case "let": return merge(visit(current.value, local), visit(current.body, new Set([...local, current.name])));
      case "match": return merge(visit(current.value, local), ...current.cases.map((matchCase) => visit(matchCase.body, new Set([...local, ...patternNames(matchCase.pattern)]))));
      case "join": return merge(
        visit(current.joinBody, new Set([...local, current.name, ...current.parameters.map(({ name }) => name)])),
        visit(current.body, new Set([...local, current.name])),
      );
      case "handler": return merge(...current.capabilities.flatMap((capability) => capability.entries.map((entry) => visit(entry.value, local))));
      case "with": return merge(visit(current.handler, local), visit(current.body, local));
    }
  };
  return visit(expression, bound);
};

const manage = (expression: Syntax.Expr, names: string[], fresh: () => string): Syntax.Expr => {
  const rename = (current: Syntax.Expr, from: string, to: string): Syntax.Expr => {
    switch (current.kind) {
      case "name": return current.name === from ? { ...current, name: to } : current;
      case "tag": return current;
      case "thunk": return { ...current, body: rename(current.body, from, to) };
      case "roll": case "unroll": case "force": case "return": case "dup": case "drop": case "assert": case "abort": return { ...current, value: rename(current.value, from, to) };
      case "tuple": return { ...current, items: current.items.map((item) => rename(item, from, to)) };
      case "call": return { ...current, callee: rename(current.callee, from, to), capabilityArguments: current.capabilityArguments.map((argument) => ({ ...argument, value: rename(argument.value, from, to) })), arguments: current.arguments.map((argument) => rename(argument, from, to)) };
      case "perform": case "jump": return { ...current, arguments: current.arguments.map((argument) => rename(argument, from, to)) };
      case "bundleAccess": return { ...current, bundle: rename(current.bundle, from, to) };
      case "bundle": return { ...current, entries: current.entries.map((entry) => ({ ...entry, value: rename(entry.value, from, to) })) };
      case "function": return { ...current, body: rename(current.body, from, to) };
      case "let": return { ...current, value: rename(current.value, from, to), body: rename(current.body, from, to) };
      case "match": return { ...current, value: rename(current.value, from, to), cases: current.cases.map((matchCase) => ({ ...matchCase, body: rename(matchCase.body, from, to) })) };
      case "join": return { ...current, joinBody: rename(current.joinBody, from, to), body: rename(current.body, from, to) };
      case "handler": return { ...current, capabilities: current.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: rename(entry.value, from, to) })) })) };
      case "with": return { ...current, handler: rename(current.handler, from, to), body: rename(current.body, from, to) };
    }
  };
  const count = (current: Syntax.Expr, name: string): number => {
    const sum = (items: Syntax.Expr[]): number => items.reduce((total, item) => total + count(item, name), 0);
    switch (current.kind) {
      case "name": return current.name === name ? 1 : 0;
      case "tag": case "dup": return 0;
      case "thunk": case "function": return freeNames(current.body, new Set(), new Set(current.kind === "function" ? current.parameters.map((parameter) => parameter.name) : [])).has(name) ? 1 : 0;
      case "roll": case "unroll": case "force": case "return": case "drop": case "assert": case "abort": return count(current.value, name);
      case "tuple": return sum(current.items);
      case "call": return count(current.callee, name) + sum(current.arguments);
      case "perform": case "jump": return sum(current.arguments);
      case "bundleAccess": return count(current.bundle, name);
      case "bundle": return sum(current.entries.map((entry) => entry.value));
      case "handler": return sum(current.capabilities.flatMap((capability) => capability.entries.map((entry) => entry.value)));
      case "let": return count(current.value, name) + count(current.body, name);
      case "match": return count(current.value, name) + Math.max(0, ...current.cases.map((matchCase) => count(matchCase.body, name)));
      case "join": return count(current.joinBody, name) + count(current.body, name);
      case "with": return count(current.handler, name) + count(current.body, name);
    }
  };
  const duplicate = (current: Syntax.Expr, name: string, replace: (copy: string) => Syntax.Expr): Syntax.Expr => {
    const copy = fresh();
    return { kind: "let", name: copy, value: { kind: "dup", value: { kind: "name", name, loc: current.loc }, loc: current.loc }, body: replace(copy), loc: current.loc };
  };
  const transform = (current: Syntax.Expr, name: string, after: number): Syntax.Expr => {
    const list = (items: Syntax.Expr[]): Syntax.Expr[] => items.map((item, index) => transform(item, name, after + items.slice(index + 1).reduce((total, later) => total + count(later, name), 0)));
    switch (current.kind) {
      case "name": return current.name === name && after > 0 ? duplicate(current, name, (copy) => ({ ...current, name: copy })) : current;
      case "tag": case "dup": return current;
      case "thunk": case "function": {
        const parameters = current.kind === "function" ? current.parameters.map((parameter) => parameter.name) : [];
        if (!freeNames(current.body, new Set(), new Set(parameters)).has(name) || after === 0) return current;
        return duplicate(current, name, (copy) => ({ ...current, body: rename(current.body, name, copy) }));
      }
      case "roll": case "unroll": case "force": case "return": case "drop": case "assert": case "abort": return { ...current, value: transform(current.value, name, after) };
      case "tuple": return { ...current, items: list(current.items) };
      case "call": {
        const items = list([current.callee, ...current.arguments]);
        return { ...current, callee: items[0] ?? current.callee, arguments: items.slice(1) };
      }
      case "perform": case "jump": return { ...current, arguments: list(current.arguments) };
      case "bundleAccess": return { ...current, bundle: transform(current.bundle, name, after) };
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
      case "let": return { ...current, value: transform(current.value, name, after + count(current.body, name)), body: transform(current.body, name, after) };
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
      case "join": return { ...current, joinBody: transform(current.joinBody, name, after + count(current.body, name)), body: transform(current.body, name, after) };
      case "with": return { ...current, handler: transform(current.handler, name, after + count(current.body, name)), body: transform(current.body, name, after) };
    }
  };
  let result = expression;
  for (const name of names.filter((name) => name !== "_")) result = count(result, name) === 0 ? sequenceDrop(result, name) : transform(result, name, 0);
  return result;
};

const alphaRename = (program: Syntax.Program): Syntax.Program => {
  const renamePattern = (pattern: Syntax.Pattern, names: Map<string, string>, level: number): { pattern: Syntax.Pattern; level: number } => {
    if (pattern.kind === "tagPattern") return { pattern, level };
    if (pattern.kind === "capturePattern") {
      if (pattern.name === "_") return { pattern, level };
      const name = `%${level}`;
      names.set(pattern.name, name);
      return { pattern: { ...pattern, name }, level: level + 1 };
    }
    let next = level;
    const items = pattern.items.map((item) => {
      const renamed = renamePattern(item, names, next);
      next = renamed.level;
      return renamed.pattern;
    });
    return { pattern: { ...pattern, items }, level: next };
  };
  const renameParameters = (parameters: Syntax.Parameter[], names: Map<string, string>, level: number): { parameters: Syntax.Parameter[]; level: number } => {
    let next = level;
    const renamed = parameters.map((parameter) => {
      if (parameter.name === "_") return parameter;
      const name = `%${next}`;
      next += 1;
      names.set(parameter.name, name);
      return { ...parameter, name };
    });
    return { parameters: renamed, level: next };
  };
  const renameExpression = (expression: Syntax.Expr, names: Map<string, string>, level: number): Syntax.Expr => {
    switch (expression.kind) {
      case "name": return { ...expression, name: names.get(expression.name) ?? expression.name };
      case "tag": return expression;
      case "thunk": return { ...expression, body: renameExpression(expression.body, new Map(names), level) };
      case "roll": case "unroll": case "force": case "return": case "dup": case "drop": case "assert": case "abort":
        return { ...expression, value: renameExpression(expression.value, names, level) };
      case "tuple": return { ...expression, items: expression.items.map((item) => renameExpression(item, names, level)) };
      case "call": return { ...expression, callee: renameExpression(expression.callee, names, level), capabilityArguments: expression.capabilityArguments.map((argument) => ({ ...argument, value: renameExpression(argument.value, names, level) })), arguments: expression.arguments.map((argument) => renameExpression(argument, names, level)) };
      case "perform": case "jump": return { ...expression, arguments: expression.arguments.map((argument) => renameExpression(argument, names, level)) };
      case "bundleAccess": return { ...expression, bundle: renameExpression(expression.bundle, names, level) };
      case "bundle": return { ...expression, entries: expression.entries.map((entry) => ({ ...entry, value: renameExpression(entry.value, new Map(names), level) })) };
      case "handler": return { ...expression, capabilities: expression.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: renameExpression(entry.value, new Map(names), level) })) })) };
      case "function": {
        const nested = new Map(names);
        const parameters = renameParameters(expression.parameters, nested, level);
        return { ...expression, parameters: parameters.parameters, body: renameExpression(expression.body, nested, parameters.level) };
      }
      case "let": {
        const value = renameExpression(expression.value, names, level);
        if (expression.name === "_") return { ...expression, value, body: renameExpression(expression.body, new Map(names), level) };
        const nested = new Map(names);
        const name = `%${level}`;
        nested.set(expression.name, name);
        return { ...expression, name, value, body: renameExpression(expression.body, nested, level + 1) };
      }
      case "match": return {
        ...expression,
        value: renameExpression(expression.value, names, level),
        cases: expression.cases.map((matchCase) => {
          const nested = new Map(names);
          const pattern = renamePattern(matchCase.pattern, nested, level);
          return { ...matchCase, pattern: pattern.pattern, body: renameExpression(matchCase.body, nested, pattern.level) };
        }),
      };
      case "join": {
        const nested = new Map(names);
        const parameters = renameParameters(expression.parameters, nested, level);
        return { ...expression, parameters: parameters.parameters, joinBody: renameExpression(expression.joinBody, nested, parameters.level), body: renameExpression(expression.body, new Map(names), level) };
      }
      case "with": return { ...expression, handler: renameExpression(expression.handler, names, level), body: renameExpression(expression.body, names, level) };
    }
  };
  return {
    declarations: program.declarations.map((declaration) => {
      if (declaration.kind !== "functionDeclaration") return declaration;
      const names = new Map<string, string>();
      const parameters = renameParameters(declaration.parameters, names, 0);
      return { ...declaration, parameters: parameters.parameters, body: renameExpression(declaration.body, names, parameters.level) };
    }),
  };
};

const addAbortCleanup = (expression: Syntax.Expr, names: string[], globals: Set<string>): Syntax.Expr => {
  const visit = (current: Syntax.Expr, state: Set<string>): Syntax.Expr => {
    const consume = (name: string): void => { state.delete(name); };
    const owed = (): string[] => [...state];
    switch (current.kind) {
      case "name": consume(current.name); return current;
      case "tag": return current;
      case "tuple": return { ...current, items: current.items.map((item) => visit(item, state)) };
      case "thunk": case "function": {
        const parameters = current.kind === "function" ? current.parameters.map(({ name }) => name) : [];
        const captures = [...freeNames(current.body, globals, new Set(parameters))].filter((name) => state.has(name));
        for (const name of captures) consume(name);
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
      case "dup": return current;
      case "call": {
        const callee = visit(current.callee, state);
        const arguments_ = current.arguments.map((argument) => visit(argument, state));
        return { ...current, callee, arguments: arguments_, abortOwed: current.mayAbort ? owed() : undefined };
      }
      case "perform": {
        const arguments_ = current.arguments.map((argument) => visit(argument, state));
        return { ...current, arguments: arguments_, abortOwed: current.mayAbort ? owed() : undefined };
      }
      case "bundleAccess": return { ...current, bundle: visit(current.bundle, state) };
      case "bundle": return { ...current, entries: current.entries.map((entry) => ({ ...entry, value: visit(entry.value, state) })) };
      case "handler": return { ...current, capabilities: current.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: visit(entry.value, state) })) })) };
      case "let": {
        const value = visit(current.value, state);
        if (current.name === "_") return { ...current, value, body: visit(current.body, state) };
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
          for (const name of bound) branch.add(name);
          const body = visit(matchCase.body, branch);
          for (const name of bound) branch.delete(name);
          result ??= branch;
          return { ...matchCase, body };
        });
        if (result !== undefined) {
          state.clear();
          for (const name of result) state.add(name);
        }
        return { ...current, value, cases };
      }
      case "join": {
        const parameters = current.parameters.map(({ name }) => name).filter((name) => name !== "_");
        const joinBody = visit(current.joinBody, new Set(parameters));
        return { ...current, joinBody, body: visit(current.body, state) };
      }
      case "jump": return { ...current, arguments: current.arguments.map((argument) => visit(argument, state)) };
      case "with": return { ...current, handler: visit(current.handler, state), body: visit(current.body, state) };
      case "abort": {
        const value = visit(current.value, state);
        let body: Syntax.Expr = { ...current, value };
        const drops = owed();
        for (const name of drops.reverse()) body = sequenceDrop(body, name);
        state.clear();
        return body;
      }
    }
  };
  return visit(expression, new Set(names.filter((name) => name !== "_")));
};

export const lower = (program: Syntax.Program): Syntax.Program => {
  program = alphaRename(program);
  const globals = new Set(program.declarations.filter((declaration): declaration is Syntax.FunctionDeclaration => declaration.kind === "functionDeclaration").map(({ name }) => name));
  let nextLevel = 0;
  const fresh = (): string => `%${nextLevel++}`;
  const lowerExpression = (expression: Syntax.Expr, bound: Set<string>): Syntax.Expr => {
    switch (expression.kind) {
      case "name": case "tag": return expression;
      case "roll": case "unroll": case "force": case "return": case "assert": case "abort": return { ...expression, value: lowerExpression(expression.value, bound) };
      case "dup": case "drop": throw new Error(`${expression.loc.line}:${expression.loc.column}: ${expression.kind} is not part of LMIR`);
      case "tuple": return { ...expression, items: expression.items.map((item) => lowerExpression(item, bound)) };
      case "call": return { ...expression, callee: lowerExpression(expression.callee, bound), arguments: expression.arguments.map((argument) => lowerExpression(argument, bound)) };
      case "perform": case "jump": return { ...expression, arguments: expression.arguments.map((argument) => lowerExpression(argument, bound)) };
      case "bundleAccess": return { ...expression, bundle: lowerExpression(expression.bundle, bound) };
      case "bundle": return { ...expression, entries: expression.entries.map((entry) => ({ ...entry, value: lowerExpression(entry.value, bound) })) };
      case "handler": return { ...expression, capabilities: expression.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: lowerExpression(entry.value, bound) })) })) };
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
        if (expression.name !== "_") nested.add(expression.name);
        const body = lowerExpression(expression.body, nested);
        return { ...expression, value, body: expression.name === "_" ? body : manage(body, [expression.name], fresh) };
      }
      case "match": return {
        ...expression,
        value: lowerExpression(expression.value, bound),
        cases: expression.cases.map((matchCase) => {
          const names = patternNames(matchCase.pattern);
          return { ...matchCase, body: manage(lowerExpression(matchCase.body, new Set([...bound, ...names])), names, fresh) };
        }),
      };
      case "join": {
        const parameters = expression.parameters.map(({ name }) => name);
        return {
          ...expression,
          joinBody: manage(lowerExpression(expression.joinBody, new Set([...bound, ...parameters])), parameters, fresh),
          body: lowerExpression(expression.body, bound),
        };
      }
      case "with": return { ...expression, handler: lowerExpression(expression.handler, bound), body: lowerExpression(expression.body, bound) };
    }
  };
  return {
    declarations: program.declarations.map((declaration) => {
      if (declaration.kind !== "functionDeclaration") return declaration;
      const levels = [...JSON.stringify(declaration).matchAll(/"name":"%(\d+)"/gu)].map((match) => Number(match[1]));
      nextLevel = Math.max(-1, ...levels) + 1;
      const names = declaration.parameters.map(({ name }) => name);
      const body = manage(lowerExpression(declaration.body, new Set(names)), names, fresh);
      return { ...declaration, body: addAbortCleanup(body, names, globals) };
    }),
  };
};
