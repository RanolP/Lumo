import type { Comput, FunctionDeclaration, Loc, Value } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";
import { childrenOf } from "#src/scope/traverse.ts";

export const validateSsaNames = (declaration: FunctionDeclaration, globals: ReadonlySet<string>): void => {
  const bind = (name: string, loc: Loc, scope: Set<string>): void => {
    if (name === "_") {return;}
    if (scope.has(name)) {fail(loc, `name '${name}' is already bound; LTIR names are SSA`);}
    scope.add(name);
  };
  const visit = (expression: Value | Comput, scope: ReadonlySet<string>, dupAllowed = false): void => {
    if (expression.kind === "dup" && !dupAllowed) {fail(expression.loc, "dup must bind its copy to a fresh name");}
    for (const child of childrenOf(expression)) {
      const nested = new Set(scope);
      for (const binder of child.binds.values) {bind(binder.name, binder.loc, nested);}
      visit(child.node, nested, expression.kind === "let" && child.slot === "value" && expression.name !== "_");
    }
  };
  const scope = new Set(globals);
  for (const parameter of declaration.parameters) {bind(parameter.name, parameter.loc, scope);}
  visit(declaration.body, scope);
};
