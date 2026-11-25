import type { Expr, Loc } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";
import { childrenOf, patternNames } from "#src/scope/traverse.ts";

export const requireLinear = (name: string, counts: ReadonlyMap<string, number>, loc: Loc): void => {
  const count = counts.get(name) ?? 0;
  if (count > 1) {fail(loc, `linear value '${name}' must be consumed exactly once, found ${count} uses`);}
};

export const usage = (expression: Expr, globals: ReadonlySet<string>): Map<string, number> => {
  const merge = (...maps: readonly ReadonlyMap<string, number>[]): Map<string, number> => {
    const result = new Map<string, number>();
    for (const map of maps) {for (const [name, count] of map) {result.set(name, (result.get(name) ?? 0) + count);}}
    return result;
  };
  switch (expression.kind) {
    case "name": { return globals.has(expression.name) ? new Map() : new Map([[expression.name, 1]]);
    }
    case "tag": { return new Map();
    }
    case "dup": {
      if (expression.value.kind !== "name") {fail(expression.loc, "dup requires a linear variable name");}
      return new Map();
    }
    case "let": {
      const body = usage(expression.body, globals);
      if (expression.name !== "_") {requireLinear(expression.name, body, expression.loc);}
      body.delete(expression.name);
      return merge(usage(expression.value, globals), body);
    }
    case "match": {
      const branches = expression.cases.map((matchCase) => {
        const branchUsage = usage(matchCase.body, globals);
        for (const name of patternNames(matchCase.pattern)) {branchUsage.delete(name);}
        return branchUsage;
      });
      const first = branches[0] ?? new Map();
      for (const branch of branches.slice(1)) {
        const names = new Set([...first.keys(), ...branch.keys()]);
        for (const name of names) {if ((first.get(name) ?? 0) !== (branch.get(name) ?? 0)) {
          fail(expression.loc, `linear value '${name}' is never consumed`);
        }}
      }
      return merge(usage(expression.value, globals), first);
    }
    case "tuple": case "thunk": case "roll": case "unroll": case "force": case "return": case "drop": case "assert": case "call":
    case "perform": case "bundleAccess": case "bundle": case "handler": case "function": case "join": case "jump": case "with": case "abort": {
      // Capability arguments carry no linear values. A join name is treated as a value global inside both join children.
      return merge(...childrenOf(expression).filter((child) => child.sort !== "capability").map((child) => {
        const childGlobals = child.binds.joins.length === 0 ? globals : new Set([...globals, ...child.binds.joins.map((binder) => binder.name)]);
        const childUsage = usage(child.node, childGlobals);
        for (const binder of child.binds.values) {childUsage.delete(binder.name);}
        return childUsage;
      }));
    }
  }
};
