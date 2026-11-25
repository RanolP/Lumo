import type { Comput, Loc, Value } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";
import { usage } from "#src/linearity/usage.ts";
import { childrenOf, patternNames, withBodyOwns } from "#src/scope/traverse.ts";

export const checkConsumptionOrder = (expression: Value | Comput, names: readonly string[], globals: ReadonlySet<string>): void => {
  const state = new Map(names.map((name) => [name, 1]));
  const requireConsumed = (name: string, loc: Loc, current: ReadonlyMap<string, number>): void => {
    if ((current.get(name) ?? 0) > 0) {fail(loc, `linear value '${name}' is never consumed`);}
  };
  const consume = (name: string, loc: Loc, current: Map<string, number>): void => {
    if (globals.has(name) || !current.has(name)) {return;}
    const available = current.get(name) ?? 0;
    if (available < 1) {fail(loc, `linear value '${name}' used after it was consumed`);}
    current.set(name, available - 1);
  };
  const visit = (currentExpression: Value | Comput, current: Map<string, number>): void => {
    switch (currentExpression.kind) {
      case "name": { consume(currentExpression.name, currentExpression.loc, current); return;
      }
      case "thunk":
      case "function": {
        const parameters = currentExpression.kind === "function" ? currentExpression.parameters.map(({ name }) => name) : [];
        const captures = usage(currentExpression.body, globals);
        for (const parameter of parameters) {captures.delete(parameter);}
        for (const name of captures.keys()) {consume(name, currentExpression.loc, current);}
        checkConsumptionOrder(currentExpression.body, [...parameters, ...captures.keys()], globals);
        return;
      }
      case "dup": {
        if (currentExpression.value.kind !== "name") {fail(currentExpression.loc, "dup requires a linear variable name");}
        const {name} = currentExpression.value;
        if (globals.has(name) || !current.has(name)) {return;}
        const available = current.get(name) ?? 0;
        if (available < 1) {fail(currentExpression.loc, `linear value '${name}' duplicated after it was consumed`);}
        return;
      }
      case "let": {
        visit(currentExpression.value, current);
        if (currentExpression.name === "_") {
          visit(currentExpression.body, current);
          return;
        }
        const previous = current.get(currentExpression.name);
        current.set(currentExpression.name, 1);
        visit(currentExpression.body, current);
        requireConsumed(currentExpression.name, currentExpression.loc, current);
        if (previous === undefined) {current.delete(currentExpression.name);}
        else {current.set(currentExpression.name, previous);}
        return;
      }
      case "match": {
        visit(currentExpression.value, current);
        let result: Map<string, number> | undefined;
        for (const matchCase of currentExpression.cases) {
          const branch = new Map(current);
          const bound = patternNames(matchCase.pattern);
          const previous = new Map(bound.map((name) => [name, branch.get(name)]));
          for (const name of bound) {branch.set(name, 1);}
          visit(matchCase.body, branch);
          for (const name of bound) {
            requireConsumed(name, matchCase.loc, branch);
            const available = previous.get(name);
            if (available === undefined) {branch.delete(name);}
            else {branch.set(name, available);}
          }
          if (result === undefined) {result = branch;}
          else {
            const branchNames = new Set([...result.keys(), ...branch.keys()]);
            for (const name of branchNames) {if ((branch.get(name) ?? 0) !== (result.get(name) ?? 0)) {
              fail(matchCase.loc, `linear value '${name}' is never consumed`);
            }}
          }
        }
        if (result !== undefined) {
          current.clear();
          for (const [name, count] of result) {current.set(name, count);}
        }
        return;
      }
      case "join": { visit(currentExpression.body, current); return;
      }
      case "with": {
        visit(currentExpression.handler, current);
        // The body is checked against only the names it owns, so an abort inside it does not demand the names this with keeps.
        const owned = new Map(withBodyOwns(currentExpression.body, current.keys()).map((name) => [name, current.get(name) ?? 0]));
        visit(currentExpression.body, owned);
        for (const [name, count] of owned) {if (current.has(name)) {current.set(name, count);}}
        return;
      }
      case "abort": {
        visit(currentExpression.value, current);
        for (const [name, count] of current) {if (count > 0) {fail(currentExpression.loc, `linear value '${name}' is never consumed before abort`);}}
        return;
      }
      case "tag": case "tuple": case "roll": case "unroll": case "force": case "return": case "drop": case "assertValue": case "assertComput": case "call":
      case "perform": case "bundleAccess": case "bundle": case "handler": case "jump": {
        // None of the remaining kinds bind values.
        for (const child of childrenOf(currentExpression)) {visit(child.node, current);}
      }
    }
  };
  visit(expression, state);
  for (const name of names) {requireConsumed(name, expression.loc, state);}
};
