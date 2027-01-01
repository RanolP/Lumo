import type { EnumDefinition, FunctionType, Type } from "#src/lumo/typing/types.ts";
import type { MethodDeclaration, TypeImplDeclaration } from "#src/lumo/syntax.ts";
import { TypeInference, fail } from "#src/lumo/typing/types.ts";
import { methodAttributes, uniqueName } from "#src/lumo/typing/signature-syntax.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import type { FunctionHeader } from "#src/lumo/typing/signature-syntax.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { implBounds } from "#src/lumo/typing/impls.ts";

// A type's head: an enum, or a built-in type by its name.
type Head = EnumDefinition | string;
// A fn of a type impl or an ext impl, whether its first parameter is Self, which lets UFCS call it, and its qualified name.
interface Method { readonly binding: Binding; readonly receiver: boolean; readonly path: string }
type Table = Readonly<Map<string, Method>>;
interface TypeImplScope {
  readonly scope: Scope;
  readonly names: Readonly<Set<string>>;
  readonly child: (parent: Scope) => Scope;
  // The enums the module declares.
  readonly own: readonly EnumDefinition[];
}
interface Block extends TypeImplScope {
  readonly source: TypeImplDeclaration;
  readonly index: number;
  readonly environment: Scope;
  readonly self: Type;
  readonly head: Head;
  readonly table: Table;
  readonly typeParameters: FunctionType["typeParameters"];
  readonly requirements: readonly Type[];
}

// A type impl's fns by its enum; a built-in type's by core's scope; each module's ext impl fns by its scope.
const enumMethods = new WeakMap<EnumDefinition, Table>();
const builtinMethods = new WeakMap<Scope, Map<string, Table>>();
const extensions = new WeakMap<Scope, Map<Head, Table>>();
// Every type impl and ext impl fn a module declares, which the modules that see it call by its LTIR name.
const members = new WeakMap<Scope, Binding[]>();

const headOf = (type: Type): Head | undefined => {
  if (type.kind === "enum") { return type.definition; }
  return type.kind === "integer" || type.kind === "float" || type.kind === "primitive" ? type.name : undefined;
};
const headName = (head: Head): string => typeof head === "string" ? head : head.name;
const tableIn = <Key>(tables: Readonly<Map<Key, Table>>, key: Key): Table => {
  const table = tables.get(key) ?? new Map<string, Method>();
  tables.set(key, table);
  return table;
};
const builtins = (scope: Scope): Map<string, Table> => {
  const core = scope.options.prelude ?? scope.root;
  const tables = builtinMethods.get(core) ?? new Map<string, Table>();
  builtinMethods.set(core, tables);
  return tables;
};
const typeTable = (head: Head, scope: Scope): Table => {
  if (typeof head === "string") { return tableIn(builtins(scope), head); }
  const table = enumMethods.get(head) ?? new Map<string, Method>();
  enumMethods.set(head, table);
  return table;
};
const extensionTable = (head: Head, scope: Scope): Table => {
  const tables = extensions.get(scope.root) ?? new Map<Head, Table>();
  extensions.set(scope.root, tables);
  return tableIn(tables, head);
};

// The fn a type impl gives a type: `Option.map`, found without an import.
const typeMethod = (head: Head, name: string, scope: Scope): Method | undefined => typeof head === "string" ? builtins(scope).get(head)?.get(name) : enumMethods.get(head)?.get(name);
// The fns named `name` that the given modules' ext impls give a type.
const extensionMethods = (head: Head, name: string, modules: readonly Scope[]): readonly Method[] => [...new Set(modules.map((module) => module.root))].flatMap((module) => {
  const found = extensions.get(module)?.get(head)?.get(name);
  return found === undefined ? [] : [found];
});
const declaredMembers = (scope: Scope): readonly Binding[] => members.get(scope.root) ?? [];

// The header names the type with distinct type parameters, each of the impl's once: `Option[T]`, not `Option[i64]` or `Pair[T, T]`.
const checkHeader = (source: TypeImplDeclaration): void => {
  const args = source.self.kind === "nameType" || source.self.kind === "projectionType" ? source.self.arguments : [];
  const names = args.map((argument) => argument.kind === "nameType" && argument.arguments.length === 0 ? argument.name : "");
  const declared = source.typeParameters.map((parameter) => parameter.name);
  const distinct = new Set(names).size === names.length && names.length === declared.length && names.every((name) => declared.includes(name));
  if (!distinct) { fail(source.self.loc, "a type impl names its type with distinct type parameters, as Option[T]"); }
};
// A type impl is written in the module that declares its type, and core's for a built-in type; an ext impl elsewhere.
const checkOwner = (source: TypeImplDeclaration, head: Head, context: Readonly<TypeImplScope>): void => {
  const own = typeof head === "string" ? context.scope.inCore() : context.own.includes(head);
  if (source.extension && own) { fail(source.loc, `${headName(head)} is declared here; attach functions to it with impl, without ext`); }
  if (!source.extension && !own) { fail(source.loc, `impl ${headName(head)} { … } is written only where ${headName(head)} is declared${typeof head === "string" ? ", which is core" : ""}; use ext impl`); }
};
// A type's fns and variants share one namespace; an ext impl's fns may not take their names.
const checkName = (method: Readonly<MethodDeclaration>, block: Readonly<Block>): void => {
  const { head, table, source } = block;
  if (typeof head !== "string" && head.variants.some((variant) => variant.name === method.name)) { fail(method.loc, `fn ${method.name} has the name of a variant of ${head.name}`); }
  if (table.has(method.name)) { fail(method.loc, `duplicate fn ${method.name} for ${headName(head)}`); }
  if (source.extension && typeMethod(head, method.name, block.scope) !== undefined) { fail(method.loc, `fn ${method.name} is already ${headName(head)}'s own`); }
};

// A fn is a function of the impl's type parameters and its own, which requires the impl's bounds and its own effects.
// Records a fn where lookups find it.
const register = (name: string, { binding, receiver }: { readonly binding: Binding; readonly receiver: boolean }, block: Readonly<Block>): void => {
  const owner = block.source.extension ? `${block.scope.options.naming?.module.split(".").at(-1) ?? "this module"}.` : "";
  block.table.set(name, { binding, receiver, path: `${owner}${headName(block.head)}.${name}` });
  members.set(block.scope.root, [...declaredMembers(block.scope), binding]);
};
// Whether a fn takes its type as its first parameter, and the name it is written as under the type. A type impl's fn
// That takes it and does not change it is a method of the type's JavaScript values, which `::` says.
const receiving = (method: Readonly<MethodDeclaration>, signature: FunctionType, block: Readonly<Block>): { readonly receiver: boolean; readonly written: string } => {
  const first = signature.parameters.at(0);
  const receiver = first !== undefined && new TypeInference().equal(first, block.self);
  const separator = receiver && !block.source.extension && method.parameters[0]?.mode === "value" ? "::" : ".";
  return { receiver, written: `${headName(block.head)}${separator}${method.name}` };
};

// The fn's name in its module, which no other top-level name has.
const localName = (method: Readonly<MethodDeclaration>, block: Readonly<Block>): string => {
  const name = `${block.source.extension ? "_E" : "_T"}${block.index}_${method.name}`;
  uniqueName(block.names, { name, loc: method.loc }, "top-level name");
  return name;
};

const methodHeader = (method: Readonly<MethodDeclaration>, block: Readonly<Block>): FunctionHeader => {
  checkName(method, block);
  const inline = methodAttributes(method);
  const name = localName(method, block);
  const environment = block.child(block.environment);
  const resolved = block.scope.resolveSignature(method, environment);
  const signature: FunctionType = { ...resolved, typeParameters: [...block.typeParameters, ...resolved.typeParameters], effects: [...block.requirements, ...resolved.effects] };
  const { receiver, written } = receiving(method, signature, block);
  const binding: Binding = { kind: "function", name: block.scope.options.naming?.global(name, written) ?? name, type: signature, loc: method.loc, mutable: false };
  register(method.name, { binding, receiver }, block);
  return { source: { ...method, kind: "functionDeclaration", name }, environment, signature, binding, ...inline === undefined ? {} : { inline } };
};

const typeImplHeader = (source: TypeImplDeclaration, index: number, context: Readonly<TypeImplScope>): readonly FunctionHeader[] => {
  checkHeader(source);
  const environment = context.child(context.scope);
  const { typeParameters, requirements } = implBounds(source, context.scope, environment);
  const self = context.scope.resolveType(source.self, environment);
  const head = headOf(self) ?? fail(source.self.loc, "a type impl attaches functions to an enum, a struct, or a built-in type");
  checkOwner(source, head, context);
  environment.bindSelf(self);
  const table = source.extension ? extensionTable(head, context.scope) : typeTable(head, context.scope);
  const block: Block = { ...context, source, index, environment, self, head, table, typeParameters, requirements };
  return source.methods.map((method) => methodHeader(method, block));
};

// The fns of a module's type impls and ext impls, which are functions of the module.
const typeImplHeaders = (sources: readonly TypeImplDeclaration[], context: Readonly<TypeImplScope>): readonly FunctionHeader[] => sources.flatMap((source, index) => typeImplHeader(source, index, context));

export { declaredMembers, extensionMethods, headOf, typeImplHeaders, typeMethod };
export type { Head, Method };
