import type { Child, Mapper, TypeSite } from "#src/scope/traverse.ts";
import type { Comput, FunctionDeclaration, Parameter, Type } from "#src/syntax.ts";
import { mapComputChildren, mapValueChildren } from "#src/scope/traverse.ts";
import { renamedValues } from "#src/types/equivalence.ts";

// The names in scope, each mapped to the level name it was renumbered to.
type Scope = Readonly<ReadonlyMap<string, string>>;
interface Renaming { readonly from: string; readonly to: string }

// A binder takes the next level after the earlier binders that bind a name; "_" binds nothing and keeps its name.
const levelName = (names: readonly string[], index: number, level: number): string => {
  const name = names[index] ?? "_";
  return name === "_" ? name : `%${level + names.slice(0, index).filter((earlier) => earlier !== "_").length}`;
};

// The name a parameter was written under, without the `$`s lowering adds to keep it apart from another binder.
const sourceName = ({ name, source }: Parameter): { readonly source?: string } => {
  const written = source ?? name.replace(/\$+$/u, "");
  return written === "_" || written.startsWith("%") ? {} : { source: written };
};

const renamingsAt = (names: readonly string[], level: number): Renaming[] => names.map((from, index) => ({ from, to: levelName(names, index, level) }));

const extended = (scope: Scope, renamings: readonly Renaming[]): Scope =>
  new Map([...scope, ...renamings.filter(({ from }) => from !== "_").map(({ from, to }): [string, string] => [from, to])]);

const bindingCount = (names: readonly string[]): number => names.filter((name) => name !== "_").length;

const binderNames = (child: Child): string[] => child.binds.values.map((binder) => binder.name);

export const renumberValues = (declaration: FunctionDeclaration): { declaration: FunctionDeclaration; nextLevel: number } => {
  const parameterNames = declaration.parameters.map(({ name }) => name);
  const parameterLevel = bindingCount(parameterNames);
  // The highest level any binder took, so lowering can take fresh names above it.
  let highest = parameterLevel - 1;
  const renamingsOf = (child: Child, level: number): Renaming[] => {
    const names = binderNames(child);
    highest = Math.max(highest, level + bindingCount(names) - 1);
    return renamingsAt(names, level);
  };
  // Value children bind nothing, so only a computation child moves to a nested scope.
  const mapperAt = (scope: Scope, level: number): Mapper => ({
    value: ({ node }) => node.kind === "name" ? { ...node, name: scope.get(node.name) ?? node.name } : mapValueChildren(node, mapperAt(scope, level)),
    comput: (child): Comput => {
      const nested = extended(scope, renamingsOf(child, level));
      const nestedLevel = level + bindingCount(binderNames(child));
      return mapComputChildren(child.node, mapperAt(nested, nestedLevel));
    },
    rename: (child) => renamingsOf(child, level).map(({ to }) => to),
    // A type the node writes names the values in scope, and inside a child the binders before it.
    type: (type: Type, inside?: TypeSite) => renamedValues(type, inside === undefined ? scope : extended(scope, renamingsOf(inside.child, level).slice(0, inside.visible))),
  });
  const renamings = renamingsAt(parameterNames, 0);
  const parameters = declaration.parameters.map((parameter, index) => ({ ...parameter, ...sourceName(parameter), name: levelName(parameterNames, index, 0), type: renamedValues(parameter.type, extended(new Map(), renamings.slice(0, index))) }));
  const scope = extended(new Map(), renamings);
  const body = mapComputChildren(declaration.body, mapperAt(scope, parameterLevel));
  return { declaration: { ...declaration, parameters, result: renamedValues(declaration.result, scope), body }, nextLevel: highest + 1 };
};
