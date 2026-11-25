import type { Expr } from "#src/syntax.ts";
import { patternNames } from "#src/scope/traverse.ts";
import { freeNames, sequenceDrop } from "#src/lowering/dup-drop.ts";

export const addAbortCleanup = (expression: Expr, names: readonly string[], globals: ReadonlySet<string>): Expr => {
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
