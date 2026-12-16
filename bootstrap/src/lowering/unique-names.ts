import type { CapabilityArgument, CapabilityInstance, Capture, Comput, Declaration, Parameter, Program, Type, TypeParameter, Value, WithEntry } from "#src/syntax.ts";
import { mapComputChildren, mapValueChildren } from "#src/scope/traverse.ts";
import type { Mapper } from "#src/scope/traverse.ts";
import { mapChildTypes } from "#src/types/substitute.ts";
import { unreachable } from "#src/diagnostic.ts";

// The new name of each type variable in scope, by the name it had.
type Scope = Readonly<ReadonlyMap<string, string>>;

// A capture names a capture variable by an identifier, which the scope renames; a capability variable keeps its name.
const renamedCapture = (capture: Capture, scope: Scope): Capture => capture.kind === "variable" && capture.args === undefined ? { ...capture, name: scope.get(capture.name) ?? capture.name } : capture;
type Of<Kind extends Comput["kind"]> = Extract<Comput, { readonly kind: Kind }>;

// Renames the type variables of one declaration, counting from _V0 and _C0 (ltir.typ, 고유 이름).
const Renamer = class {
  private variables = 0;
  private captures = 0;

  public declaration(declaration: Declaration): Declaration {
    switch (declaration.kind) {
      case "typeDeclaration": {
        const [parameters, scope] = this.bind(declaration.parameters, new Map());
        return { ...declaration, parameters, body: this.type(declaration.body, scope) };
      }
      case "capabilityDeclaration": {
        const [parameters, scope] = this.bind(declaration.parameters, new Map());
        return { ...declaration, parameters, entries: declaration.entries.map((entry) => ({ ...entry, type: this.type(entry.type, scope) })) };
      }
      case "functionDeclaration": {
        const [typeParameters, scope] = this.bind(declaration.typeParameters, new Map());
        return { ...declaration, ...this.signature(declaration, scope), typeParameters, body: this.comput(declaration.body, scope) };
      }
      default: { return unreachable(declaration); }
    }
  }

  // Fresh names for binders, each keeping the name it was written with, and the scope inside them.
  private bind(binders: readonly TypeParameter[], scope: Scope): readonly [readonly TypeParameter[], Scope] {
    const fresh = binders.map((binder): TypeParameter => ({ ...binder, name: this.fresh(binder.kindAnnotation === "capture"), source: binder.source ?? binder.name }));
    return [fresh, new Map([...scope, ...binders.map((binder, index): [string, string] => [binder.name, fresh[index].name])])];
  }

  private fresh(capture: boolean): string {
    if (capture) { this.captures += 1; return `_C${this.captures - 1}`; }
    this.variables += 1;
    return `_V${this.variables - 1}`;
  }

  private type(type: Type, scope: Scope): Type {
    const rename = (name: string): string => scope.get(name) ?? name;
    if (type.kind === "mu") { return this.mu(type, scope); }
    if (type.kind === "forall") {
      const [parameters, inner] = this.bind(type.parameters, scope);
      return { ...type, parameters, body: this.type(type.body, inner) };
    }
    const mapped = mapChildTypes(type, (child) => this.type(child, scope));
    const named = mapped.kind === "name" ? { ...mapped, name: rename(mapped.name) } : mapped;
    return "captures" in named && named.captures !== undefined ? { ...named, captures: named.captures.map((capture) => renamedCapture(capture, scope)) } : named;
  }

  // Lowering names a mu's binder apart from every written name, and LIPIR compares mu types by that name, so it stays.
  private mu(type: Extract<Type, { readonly kind: "mu" }>, scope: Scope): Type {
    const inner = new Map(scope);
    inner.delete(type.name);
    return { ...type, body: this.type(type.body, inner), ...type.captures === undefined ? {} : { captures: type.captures.map((capture) => renamedCapture(capture, scope)) } };
  }

  private instance<Instance extends CapabilityInstance>(instance: Instance, scope: Scope): Instance {
    return instance.args === undefined ? instance : { ...instance, args: instance.args.map((arg) => this.type(arg, scope)) };
  }

  // A capability argument's target and variable are instances, whose type arguments follow the scope's.
  private handed(args: readonly CapabilityArgument[], scope: Scope): readonly CapabilityArgument[] {
    return args.map((arg) => ({ ...arg, target: this.instance(arg.target, scope), variable: this.instance(arg.variable, scope) }));
  }

  private parameters(parameters: readonly Parameter[], scope: Scope): readonly Parameter[] {
    return parameters.map((parameter) => ({ ...parameter, type: this.type(parameter.type, scope) }));
  }

  private signature(node: Pick<Of<"function">, "effects" | "parameters" | "result">, scope: Scope): Pick<Of<"function">, "effects" | "parameters" | "result"> {
    return { effects: node.effects.map((effect) => this.instance(effect, scope)), parameters: this.parameters(node.parameters, scope), result: this.type(node.result, scope) };
  }

  private mapper(scope: Scope): Mapper {
    return { value: ({ node }) => this.value(node, scope), comput: ({ node }) => this.comput(node, scope) };
  }

  private value(node: Value, scope: Scope): Value {
    const own = node.kind === "assertValue" ? { ...node, type: this.type(node.type, scope) } : node;
    return mapValueChildren(own, this.mapper(scope));
  }

  private comput(node: Comput, scope: Scope): Comput {
    if (node.kind === "function") {
      const [typeParameters, inner] = this.bind(node.typeParameters, scope);
      return mapComputChildren({ ...node, ...this.signature(node, inner), typeParameters }, this.mapper(inner));
    }
    return mapComputChildren(this.ownTypes(node, scope), this.mapper(scope));
  }

  // The node with the types it holds itself renamed; its children are left to the mapper.
  private ownTypes(node: Comput, scope: Scope): Comput {
    switch (node.kind) {
      case "assertComput": { return { ...node, type: this.type(node.type, scope) }; }
      case "call": { return { ...node, typeArguments: node.typeArguments.map((arg) => this.type(arg, scope)), capabilityArguments: this.handed(node.capabilityArguments, scope) }; }
      case "perform": { return { ...node, ...node.args === undefined ? {} : { args: node.args.map((arg) => this.type(arg, scope)) }, ...node.capabilityArguments === undefined ? {} : { capabilityArguments: this.handed(node.capabilityArguments, scope) } }; }
      case "handler": { return { ...node, result: this.type(node.result, scope), capabilities: node.capabilities.map((capability) => this.instance(capability, scope)) }; }
      case "with": { return { ...node, entries: node.entries.map((entry) => this.entry(entry, scope)) }; }
      case "abort": case "bundle": case "bundleAccess": case "drop": case "dup": case "force": case "function": case "jump": case "let": case "match": case "return": { return node; }
      default: { return unreachable(node); }
    }
  }

  private entry(entry: WithEntry, scope: Scope): WithEntry {
    return entry.kind === "handlerEntry" ? { ...entry, bindings: entry.bindings.map((binding) => this.instance(binding, scope)) } : { ...entry, parameters: this.parameters(entry.parameters, scope) };
  }
};

/**
 * Renames every type variable a lowered program binds (ltir.typ, 고유 이름): type parameters become _V0, _V1 and capture
 * variables _C0, _C1, counted in each declaration so that one declaration's edit leaves another's names alone. Each
 * keeps the name the program wrote as its source.
 * @param {Program} program A program whose type variables carry the names the source wrote.
 * @returns {Program} The program with no type variable sharing a name with a declaration.
 */
export const uniqueTypeNames = (program: Program): Program => ({ declarations: program.declarations.map((declaration) => new Renamer().declaration(declaration)) });
