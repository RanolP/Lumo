import type { Comput, FunctionDeclaration, Value } from "#src/syntax.ts";
import type { Binder } from "#src/scope/traverse.ts";
import { childrenOf } from "#src/scope/traverse.ts";
import { fail } from "#src/diagnostic.ts";

type Scope = Readonly<ReadonlySet<string>>;

// The scope a binder extends; binding a name the scope already holds breaks SSA.
const bind = (scope: Scope, binder: Binder): Scope => {
  if (binder.name === "_") {return scope;}
  if (scope.has(binder.name)) {fail(binder.loc, `name '${binder.name}' is already bound; LTIR names are SSA`);}
  return new Set([...scope, binder.name]);
};

const bindAll = (scope: Scope, binders: readonly Binder[]): Scope => {
  let result = scope;
  for (const binder of binders) {result = bind(result, binder);}
  return result;
};

const visit = (expression: Value | Comput, scope: Scope, dupAllowed = false): void => {
  if (expression.kind === "dup" && !dupAllowed) {fail(expression.loc, "dup must bind its copy to a fresh name");}
  for (const child of childrenOf(expression)) {
    visit(child.node, bindAll(scope, child.binds.values), expression.kind === "let" && child.slot === "value" && expression.name !== "_");
  }
};

export const validateSsaNames = (declaration: FunctionDeclaration, globals: Readonly<ReadonlySet<string>>): void => {
  visit(declaration.body, bindAll(globals, declaration.parameters));
};
