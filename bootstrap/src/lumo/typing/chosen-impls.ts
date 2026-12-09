import type { CapabilityType, ImplDefinition, InlineMethod, Type, TypeInference } from "#src/lumo/typing/types.ts";
import type { ChosenImpl, Expression as SourceExpression } from "#src/lumo/syntax.ts";
import { checkInlineMethods, checkSignature } from "#src/lumo/typing/impls.ts";
import { fail, modeOf, substitute } from "#src/lumo/typing/types.ts";
import { Environment } from "#src/lumo/typing/environment.ts";
import type { Expression } from "#src/lumo/typing/elaborated.ts";
import type { Requirement } from "#src/lumo/typing/resolve.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { bindParameters } from "#src/lumo/typing/signature-syntax.ts";

type Inference = Readonly<InstanceType<typeof TypeInference>>;
// Where a with is written: its scope, the enclosing function's requirements and the withs around it, innermost first.
interface Around { readonly environment: Scope; readonly effects: readonly Type[]; readonly chosen?: Requirement["chosen"] }
// `abort` is the type an abort in a fn! fn of an impl that may abort ends its with with; elsewhere abort is an error.
interface Context extends Around { readonly abort?: Type; readonly directAbort?: true; readonly abortRefused?: string }
// The elaborator's own elaboration of an expression in a context, and the requirements it resolves once inference is
// Complete, in the order they are met.
interface Elaborating {
  readonly expression: (source: SourceExpression, context: Context, expected?: Type) => Expression;
  readonly requirements: () => Requirement[];
}

// The named impl a path names: `descending` in this module or core, or `util.descending` in a module it imports. An
// Unnamed impl is known only by its hidden name, which a with may not choose.
const namedImpl = ({ path, loc }: Readonly<Extract<ChosenImpl, { readonly kind: "namedChoice" }>>, environment: Scope): ImplDefinition => {
  const name = path.at(-1) ?? "";
  const [first, ...rest] = path;
  const modules = rest.length === 0 ? [environment, environment.options.prelude] : [rest.length === 1 ? environment.imported(first) : undefined];
  const impls = modules.flatMap((module) => module === undefined ? [] : [...module.impls.values()]);
  const found = impls.find((impl) => impl.name === name);
  if (found !== undefined) { return found; }
  const hidden = new Set(modules.map((module) => module?.options.naming?.global(name) ?? name));
  return fail(loc, impls.some((impl) => impl.name === undefined && hidden.has(impl.global)) ? `impl ${path.join(".")} is unnamed; a with chooses only a named impl` : `unknown impl ${path.join(".")}`);
};

// The instance a binding writes, `PartialOrd[i64]`; associated types it leaves unwritten are inferred.
const writtenInstance = ({ instance, loc }: Readonly<ChosenImpl>, environment: Scope, inference: Inference): CapabilityType => {
  const resolved = environment.resolveEffect(instance, environment, { fill: (parameter) => inference.instantiate([parameter], loc).get(parameter) ?? parameter, implemented: true });
  return resolved.kind === "capability" ? resolved : fail(loc, "a with chooses an impl for a cap instance, such as PartialOrd[i64]");
};

// A with's own requirement: the written instance, met by the named impl chosen for it and nothing else, whose bounds are
// Met where the with is written. An impl that may abort gives the type its with's scope has, `abort R`, at type
// Arguments the with fixes before the impl is matched to the instance, since R may name a parameter the instance does not.
const chooseImpl = (binding: Readonly<ChosenImpl>, around: Around, inference: Inference): { readonly requirement: Requirement; readonly abort: Type | undefined } => {
  const { environment } = around;
  if (binding.kind === "inlineChoice") { return fail(binding.loc, "internal error: an inline impl reached chooseImpl"); }
  const required = [writtenInstance(binding, environment, inference)];
  const impl = namedImpl(binding, environment);
  const preset = impl.abort === undefined ? undefined : inference.instantiate(impl.typeParameters, binding.loc);
  const requirement: Requirement = { required, named: [impl], ...preset === undefined ? {} : { preset: [preset] }, allowed: around.effects, environment, loc: binding.loc, instances: [], chosen: around.chosen ?? [] };
  return { requirement, abort: impl.abort === undefined || preset === undefined ? undefined : substitute(impl.abort, preset) };
};

// A with, the impl it chooses and the aborts of that impl's fns; the expressions within them are the elaborator's.
const WithElaborator = class {
  private readonly inference: Inference;
  private readonly elaborating: Elaborating;
  public constructor(inference: Inference, elaborating: Elaborating) { this.inference = inference; this.elaborating = elaborating; }
  private node(loc: SourceExpression["loc"], type: Type): Pick<Expression, "loc" | "type" | "mode"> { return { loc, type, mode: modeOf(this.inference.resolve(type)) }; }
  // A with is the rest of its block, whose calls see the impl it chose before the enclosing function's bounds and the unnamed impls.
  public with(source: Extract<SourceExpression, { readonly kind: "with" }>, context: Context, expected: Type | undefined): Expression {
    const { requirement, abort } = source.binding.kind === "inlineChoice" ? this.inlineImpl(source.binding, context) : chooseImpl(source.binding, context, this.inference);
    this.elaborating.requirements().push(requirement);
    const body = this.elaborating.expression(source.body, { ...context, chosen: [requirement, ...context.chosen ?? []] }, expected ?? abort);
    // The impl's clauses end the with with a value of its abort type, so the with's scope has that type too.
    if (abort !== undefined) { this.inference.compatible(abort, body.type, source.loc); }
    if (abort !== undefined && this.inference.resolve(body.type).kind === "never") { this.inference.unify(abort, expected ?? body.type, source.loc); }
    return { ...this.node(source.loc, body.type), kind: "block", statements: [], result: body, chosen: requirement.instances };
  }
  // `with AllocError { fn! out_of_memory(size: usize): ! = abort Option.none };` implements the instance in place. Its fns
  // Are checked here as closures are, seeing the names and requirements around the with, and its abort type, when left
  // Out, is the type of the with's scope.
  private inlineImpl(source: Extract<ChosenImpl, { readonly kind: "inlineChoice" }>, context: Context): { readonly requirement: Requirement; readonly abort: Type } {
    const { environment } = context;
    const instance = writtenInstance(source, environment, this.inference);
    checkInlineMethods(source, instance);
    if (source.associated.length > 0) { return fail(source.associated[0].loc, "an impl written in a with gives no associated types"); }
    const abort = source.abort === undefined ? this.inference.instantiate([{ kind: "parameter", name: "abort type", loc: source.loc }], source.loc).values().next().value ?? fail(source.loc, "internal error: no abort type") : environment.resolveType(source.abort, environment);
    const inline = source.methods.map((method): InlineMethod => {
      if (method.typeParameters.length > 0 || method.effects.length > 0) { return fail(method.loc, "an impl's fn takes no type parameters or effects"); }
      if (method.parameters.some((parameter) => parameter.mode !== "value")) { return fail(method.loc, "an impl written in a with does not yet take mut or let parameters"); }
      const scope = new Environment(environment);
      const signature = scope.resolveSignature(method, scope);
      checkSignature(method, signature, instance);
      const parameters = bindParameters(method, signature, scope);
      const body = this.elaborating.expression(method.body, { environment: scope, effects: context.effects, ...context.chosen === undefined ? {} : { chosen: context.chosen }, ...method.aborts ? { abort, directAbort: true as const } : { abortRefused: `operation ${method.name} is not fn!` } }, signature.result);
      return { operation: method.name, signature, parameters, body, aborts: method.aborts, loc: method.loc };
    });
    const impl: ImplDefinition = { name: undefined, global: "with", loc: source.loc, typeParameters: [], requirements: [], instance, methods: [], abort, inline };
    return { requirement: { required: [instance], named: [impl], allowed: context.effects, environment, loc: source.loc, instances: [], chosen: context.chosen ?? [] }, abort };
  }
  // `abort v` ends the with that chose the impl with v, so it does not return.
  public abort(source: Extract<SourceExpression, { readonly kind: "abort" }>, context: Context): Expression {
    if (context.abort === undefined) { return fail(source.loc, `abort is written only in a fn! fn of an impl that may abort${context.abortRefused === undefined ? ": a named impl whose header ends in abort R, or one written in a with" : `; ${context.abortRefused}`}`); }
    const value = this.elaborating.expression(source.value, context, context.abort);
    const { environment } = context;
    const capability = environment.options.prelude?.capabilities.get("Abort") ?? environment.capabilities.get("Abort") ?? fail(source.loc, "internal error: core has no Abort");
    return { ...this.node(source.loc, { kind: "never" }), kind: "abort", value, capability, direct: context.directAbort === true };
  }
};

export { WithElaborator };
export type { Context };
