import type { Comput, FunctionDeclaration } from "#src/syntax.ts";
import type { Child, Mapper } from "#src/scope/traverse.ts";
import { mapComputChildren, mapValueChildren } from "#src/scope/traverse.ts";

interface State {
  highest: number;
}

interface RenameBindersOptions { child: Child; level: number; names: Map<string, string>; state: State }

const renamedBinders = ({ child, level, names, state }: RenameBindersOptions): readonly string[] => {
  let next = level;
  return child.binds.values.map((binder) => {
    if (binder.name === "_") {
      return binder.name;
    }
    const name = `%${next}`;
    next += 1;
    state.highest = Math.max(state.highest, next - 1);
    names.set(binder.name, name);
    return name;
  });
};

const binderCount = (child: Child): number => child.binds.values.filter((binder) => binder.name !== "_").length;

export const renumberValues = (declaration: FunctionDeclaration): { declaration: FunctionDeclaration; nextLevel: number } => {
  const names = new Map<string, string>();
  const state: State = { highest: -1 };
  let parameterLevel = 0;
  const parameters = declaration.parameters.map((parameter) => {
    if (parameter.name === "_") {
      return parameter;
    }
    const name = `%${parameterLevel}`;
    state.highest = parameterLevel;
    parameterLevel += 1;
    names.set(parameter.name, name);
    return { ...parameter, name };
  });
  // Value children bind nothing, so only a computation child moves to a nested scope.
  const mapperAt = (scope: ReadonlyMap<string, string>, level: number): Mapper => ({
    value: ({ node }) => node.kind === "name" ? { ...node, name: scope.get(node.name) ?? node.name } : mapValueChildren(node, mapperAt(scope, level)),
    comput: (child): Comput => {
      const nested = new Map(scope);
      renamedBinders({ child, level, names: nested, state });
      return mapComputChildren(child.node, mapperAt(nested, level + binderCount(child)));
    },
    rename: (child) => renamedBinders({ child, level, names: new Map(scope), state }),
  });
  return {
    declaration: { ...declaration, parameters, body: mapComputChildren(declaration.body, mapperAt(names, parameterLevel)) },
    nextLevel: state.highest + 1,
  };
};
