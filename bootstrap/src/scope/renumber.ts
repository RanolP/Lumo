import type { Expr, FunctionDeclaration } from "#src/syntax.ts";
import { mapChildren } from "#src/scope/traverse.ts";

type MapChildrenMapper = Parameters<typeof mapChildren>[1];
type Child = Parameters<MapChildrenMapper>[0];
type Sort = Child["sort"];

interface State {
  highest: number;
}

interface RenameBindersOptions { child: Child; level: number; names: Map<string, string>; state: State }
interface VisitOptions { readonly node: Expr; readonly scope: ReadonlyMap<string, string>; readonly level: number; readonly sort: Sort }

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
  const visit = ({ node, scope, level, sort }: VisitOptions): Expr => {
    if (node.kind === "name") {
      return sort === "capability" ? node : { ...node, name: scope.get(node.name) ?? node.name };
    }
    return mapChildren(
      node,
      (current) => {
        const nested = new Map(scope);
        renamedBinders({ child: current, level, names: nested, state });
        return visit({ node: current.node, scope: nested, level: level + binderCount(current), sort: current.sort });
      },
      (current) => {
        const nested = new Map(scope);
        return renamedBinders({ child: current, level, names: nested, state });
      },
    );
  };
  return {
    declaration: { ...declaration, parameters, body: visit({ node: declaration.body, scope: names, level: parameterLevel, sort: "computation" }) },
    nextLevel: state.highest + 1,
  };
};
