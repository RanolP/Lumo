import type { CapabilityType, FunctionType, ImplDefinition } from "#src/lumo/typing/types.ts";
import type { ImplHeader, ImplScope, ImplSource } from "#src/lumo/typing/impls.ts";
import { hiddenName, implHeader, moduleOf } from "#src/lumo/typing/impls.ts";
import { operationAt, ownInstance, superInstances } from "#src/lumo/typing/supers.ts";
import type { FunctionHeader } from "#src/lumo/typing/signature-syntax.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import type { Expression as SourceExpression } from "#src/lumo/syntax.ts";
import { uniqueName } from "#src/lumo/typing/signature-syntax.ts";

// The impls that make the instances a cap's instance holds. `cap Args: List[String] {}` has the view
// `impl _{Args}() = List[String] { fn len(): usize = Args.len(); … }`: each fn performs the operation the cap has from its
// Super. Only an instance already found is seen through one (resolve.ts); it is no impl to find or to choose by name.

type Operation = CapabilityType["definition"]["operations"][number];

const viewMethod = (own: CapabilityType, { instance, operation, name }: { readonly instance: CapabilityType; readonly operation: Operation; readonly name: string }, environment: Scope): FunctionHeader => {
  const { definition, definition: { loc } } = own;
  const expected = operationAt(instance, operation);
  const signature: FunctionType = { ...expected, typeParameters: definition.typeParameters, effects: [own, ...expected.effects.slice(1)] };
  const parameters = operation.parameterNames.map((_written, position) => ({ name: `a${position}`, mode: expected.modes?.[position] ?? "value", type: { kind: "unitType", loc }, loc }) as const);
  const args = parameters.map((parameter): SourceExpression => {
    const place = { kind: "identifier", name: parameter.name, loc } as const;
    return parameter.mode === "value" ? place : { kind: "modeArgument", mode: parameter.mode, place, loc };
  });
  const body = { kind: "dottedCall", receiver: { kind: "identifier", name: definition.name, loc }, member: operation.name, arguments: args, loc } as const;
  // The signature is made here, so the source's types are never read.
  const source = { kind: "functionDeclaration", name, typeParameters: [], effects: [], parameters, result: { kind: "unitType", loc }, body, loc } as const;
  return { source, environment, signature, binding: { kind: "function", name: environment.options.naming?.global(name) ?? name, type: signature, loc, mutable: false }, abortRefused: "a view does not abort" };
};

const viewHeader = (own: CapabilityType, { instance, index }: { readonly instance: CapabilityType; readonly index: number }, { scope, names, child }: ImplScope): ImplHeader => {
  const { definition } = own;
  const name = hiddenName(index);
  uniqueName(names, { name, loc: definition.loc }, "top-level name");
  const { operations } = instance.definition;
  const methods = operations.map((operation) => viewMethod(own, { instance, operation, name: hiddenName(index, operation.name) }, child(scope)));
  const view: ImplDefinition = { name: undefined, view: true, global: scope.options.naming?.global(name) ?? name, ...moduleOf(scope), loc: definition.loc, typeParameters: definition.typeParameters, requirements: [own], instance, methods: methods.map((method, position) => ({ operation: operations[position].name, binding: method.binding })) };
  return { definition: view, methods };
};

// The views of the caps a module declares. An implicit cap is required without being looked up, so it has none.
const viewHeaders = (first: number, context: ImplScope): readonly ImplHeader[] => {
  const { scope } = context;
  const own = [...scope.capabilities.values()].filter((definition) => !definition.implicit && definition.module === scope.options.naming?.module);
  const held = own.flatMap((definition) => superInstances(ownInstance(definition)).map((instance) => [ownInstance(definition), instance] as const));
  return held.map(([cap, instance], position) => viewHeader(cap, { instance, index: first + position }, context));
};
// A module's impls: those it writes, then the views of its caps.
const implHeaders = (sources: readonly ImplSource[], context: ImplScope): readonly ImplHeader[] => [...sources.map((source, index) => implHeader(source, index, context)), ...viewHeaders(sources.length, context)];

export { implHeaders };
