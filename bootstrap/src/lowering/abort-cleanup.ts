import type { Comput, Value } from "#src/syntax.ts";
import { isValue } from "#src/syntax.ts";
import { patternNames } from "#src/scope/traverse.ts";
import { freeNames, sequenceDrop } from "#src/lowering/dup-drop.ts";

export const addAbortCleanup = (expression: Comput, names: readonly string[], globals: ReadonlySet<string>): Comput => {
  type Visit = (body: Comput, state: Set<string>) => Comput;
  // The computation visitor is passed in because closures and values recurse back into it.
  const closureBody = (body: Comput, parameters: readonly string[], state: Set<string>, visit: Visit): Comput => {
    const captures = [...freeNames(body, globals, new Set(parameters))].filter((name) => state.has(name));
    for (const name of captures) {state.delete(name);}
    return visit(body, new Set([...parameters, ...captures].filter((name) => name !== "_")));
  };
  const visitValue = (current: Value, state: Set<string>, visit: Visit): Value => {
    switch (current.kind) {
      case "name": { state.delete(current.name); return current;
      }
      case "tag": { return current;
      }
      case "tuple": { return { ...current, items: current.items.map((item) => visitValue(item, state, visit)) };
      }
      case "thunk": { return { ...current, body: closureBody(current.body, [], state, visit) };
      }
      case "roll": case "unroll": case "assert": { return { ...current, value: visitValue(current.value, state, visit) };
      }
    }
  };
  const visitComput = (current: Comput, state: Set<string>): Comput => {
    const owed = (): string[] => [...state];
    switch (current.kind) {
      case "function": { return { ...current, body: closureBody(current.body, current.parameters.map(({ name }) => name), state, visitComput) };
      }
      case "return": case "drop": { return { ...current, value: visitValue(current.value, state, visitComput) };
      }
      case "assert": { return { ...current, value: visitComput(current.value, state) };
      }
      case "force": {
        const value = visitValue(current.value, state, visitComput);
        return { ...current, value, abortOwed: current.mayAbort ? owed() : undefined };
      }
      case "dup": { return current;
      }
      case "call": {
        const callee = isValue(current.callee) ? visitValue(current.callee, state, visitComput) : visitComput(current.callee, state);
        const arguments_ = current.arguments.map((argument) => visitValue(argument, state, visitComput));
        return { ...current, callee, arguments: arguments_, abortOwed: current.mayAbort ? owed() : undefined };
      }
      case "perform": {
        const arguments_ = current.arguments.map((argument) => visitValue(argument, state, visitComput));
        return { ...current, arguments: arguments_, abortOwed: current.mayAbort ? owed() : undefined };
      }
      case "bundleAccess": { return { ...current, bundle: visitComput(current.bundle, state) };
      }
      case "bundle": { return { ...current, entries: current.entries.map((entry) => ({ ...entry, value: visitComput(entry.value, state) })) };
      }
      case "handler": { return { ...current, capabilities: current.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: visitComput(entry.value, state) })) })) };
      }
      case "let": {
        const value = visitComput(current.value, state);
        if (current.name === "_") {return { ...current, value, body: visitComput(current.body, state) };}
        state.add(current.name);
        const body = visitComput(current.body, state);
        state.delete(current.name);
        return { ...current, value, body };
      }
      case "match": {
        const value = visitValue(current.value, state, visitComput);
        let result: Set<string> | undefined;
        const cases = current.cases.map((matchCase) => {
          const branch = new Set(state);
          const bound = patternNames(matchCase.pattern).filter((name) => name !== "_");
          for (const name of bound) {branch.add(name);}
          const body = visitComput(matchCase.body, branch);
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
        const joinBody = visitComput(current.joinBody, new Set(parameters));
        return { ...current, joinBody, body: visitComput(current.body, state) };
      }
      case "jump": { return { ...current, arguments: current.arguments.map((argument) => visitValue(argument, state, visitComput)) };
      }
      case "with": { return { ...current, handler: visitComput(current.handler, state), body: visitComput(current.body, state) };
      }
      case "abort": {
        const value = visitValue(current.value, state, visitComput);
        let body: Comput = { ...current, value };
        const drops = owed();
        for (const name of drops.reverse()) {body = sequenceDrop(body, name);}
        state.clear();
        return body;
      }
    }
  };
  return visitComput(expression, new Set(names.filter((name) => name !== "_")));
};
