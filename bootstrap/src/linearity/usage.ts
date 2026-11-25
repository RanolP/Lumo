import type { Expr, Loc } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";
import { patternNames } from "#src/scope/traverse.ts";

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
    case "tuple": { return merge(...expression.items.map((item) => usage(item, globals)));
    }
    case "thunk":
    case "roll":
    case "unroll":
    case "force":
    case "return":
    case "drop": {
      return usage(expression.kind === "thunk" ? expression.body : expression.value, globals);
    }
    case "dup": {
      if (expression.value.kind !== "name") {fail(expression.loc, "dup requires a linear variable name");}
      return new Map();
    }
    case "assert": { return usage(expression.value, globals);
    }
    case "call": { return merge(usage(expression.callee, globals), ...expression.arguments.map((argument) => usage(argument, globals)));
    }
    case "perform": { return merge(...expression.arguments.map((argument) => usage(argument, globals)));
    }
    case "bundleAccess": { return usage(expression.bundle, globals);
    }
    case "bundle": { return merge(...expression.entries.map((entry) => usage(entry.value, globals)));
    }
    case "handler": { return merge(...expression.capabilities.flatMap((implementation) => implementation.entries.map((entry) => usage(entry.value, globals))));
    }
    case "function": {
      const usages = usage(expression.body, globals);
      for (const parameter of expression.parameters) {usages.delete(parameter.name);}
      return usages;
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
    case "join": {
      const joinBody = usage(expression.joinBody, new Set([...globals, expression.name]));
      for (const parameter of expression.parameters) {joinBody.delete(parameter.name);}
      return merge(joinBody, usage(expression.body, new Set([...globals, expression.name])));
    }
    case "jump": { return merge(...expression.arguments.map((argument) => usage(argument, globals)));
    }
    case "with": {
      return merge(usage(expression.handler, globals), usage(expression.body, globals));
    }
    case "abort": { return usage(expression.value, globals);
    }
  }
};
