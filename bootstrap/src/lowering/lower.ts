import type { Comput, Program, Value } from "#src/syntax.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { renumberValues } from "#src/scope/renumber.ts";
import { patternNames } from "#src/scope/traverse.ts";
import { dropBeforeAbort } from "#src/lowering/abort-cleanup.ts";
import { freeNames, manage, orderCopies } from "#src/lowering/dup-drop.ts";

export const lower = (program: TypedProgram): Program => {
  const globals = new Set(program.declarations.filter((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration").map(({ name }) => name));
  let nextLevel = 0;
  const fresh = (): string => `%${nextLevel++}`;
  // The thunk body is lowered by lowerComput, passed in because the two recurse into each other.
  const lowerValue = (value: Value, bound: ReadonlySet<string>, lowerBody: (body: Comput, bound: ReadonlySet<string>) => Comput): Value => {
    switch (value.kind) {
      case "name": case "tag": { return value;}
      case "roll": case "unroll": case "assertValue": { return { ...value, value: lowerValue(value.value, bound, lowerBody) };}
      case "tuple": { return { ...value, items: value.items.map((item) => lowerValue(item, bound, lowerBody)) };
      }
      case "thunk": {
        const captures = [...freeNames(value.body, globals)].filter((name) => bound.has(name));
        return { ...value, body: manage(lowerBody(value.body, new Set([...bound, ...captures])), captures, fresh) };
      }
    }
  };
  const lowerComput = (expression: Comput, bound: ReadonlySet<string>): Comput => {
    switch (expression.kind) {
      case "force": case "return": case "abort": { return { ...expression, value: lowerValue(expression.value, bound, lowerComput) };}
      case "assertComput": { return { ...expression, value: lowerComput(expression.value, bound) };}
      case "dup": case "drop": { throw new Error(`${expression.loc.line}:${expression.loc.column}: ${expression.kind} is not part of LMIR`);}
      case "call": {
        const callee = expression.callee.kind === "name" ? expression.callee : lowerComput(expression.callee, bound);
        return { ...expression, callee, arguments: expression.arguments.map((argument) => lowerValue(argument, bound, lowerComput)) };
      }
      case "perform": case "jump": { return { ...expression, arguments: expression.arguments.map((argument) => lowerValue(argument, bound, lowerComput)) };}
      case "bundleAccess": { return { ...expression, bundle: lowerComput(expression.bundle, bound) };
      }
      case "bundle": { return { ...expression, entries: expression.entries.map((entry) => ({ ...entry, value: lowerComput(entry.value, bound) })) };
      }
      case "handler": { return { ...expression, capabilities: expression.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: lowerComput(entry.value, bound) })) })) };
      }
      case "function": {
        const parameters = expression.parameters.map(({ name }) => name);
        const captures = [...freeNames(expression.body, globals, new Set(parameters))].filter((name) => bound.has(name));
        const nested = new Set([...bound, ...parameters, ...captures]);
        return { ...expression, body: manage(lowerComput(expression.body, nested), [...parameters, ...captures], fresh) };
      }
      case "let": {
        const value = lowerComput(expression.value, bound);
        const nested = new Set(bound);
        if (expression.name !== "_") {nested.add(expression.name);}
        const body = lowerComput(expression.body, nested);
        return { ...expression, value, body: expression.name === "_" ? body : manage(body, [expression.name], fresh) };
      }
      case "match": { return {
        ...expression,
        value: lowerValue(expression.value, bound, lowerComput),
        cases: expression.cases.map((matchCase) => {
          const names = patternNames(matchCase.pattern);
          return { ...matchCase, body: manage(lowerComput(matchCase.body, new Set([...bound, ...names])), names, fresh) };
        }),
      };
      }
      case "join": {
        const parameters = expression.parameters.map(({ name }) => name);
        return {
          ...expression,
          joinBody: manage(lowerComput(expression.joinBody, new Set([...bound, ...parameters])), parameters, fresh),
          body: lowerComput(expression.body, bound),
        };
      }
      case "with": { return { ...expression, handler: lowerComput(expression.handler, bound), body: lowerComput(expression.body, bound) };
      }
    }
  };
  return {
    declarations: program.declarations.map((declaration) => {
      if (declaration.kind !== "functionDeclaration") {return declaration;}
      const renamed = renumberValues(declaration);
      nextLevel = renamed.nextLevel;
      const names = renamed.declaration.parameters.map(({ name }) => name);
      const managed = manage(lowerComput(renamed.declaration.body, new Set(names)), names, fresh);
      const body = orderCopies(managed);
      return { ...renamed.declaration, body: dropBeforeAbort(body, names, globals) };
    }),
  };
};
