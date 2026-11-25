import type { Expr, FunctionDeclaration, Program } from "#src/syntax.ts";
import { renumberValues } from "#src/scope/renumber.ts";
import { patternNames } from "#src/scope/traverse.ts";
import { addAbortCleanup } from "#src/lowering/abort-cleanup.ts";
import { freeNames, manage } from "#src/lowering/dup-drop.ts";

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
