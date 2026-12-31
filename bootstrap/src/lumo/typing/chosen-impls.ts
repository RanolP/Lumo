import type { Binding, Contract, Expression } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityDefinition, CapabilityType, ImplDefinition, InlineMethod, Type, TypeInference } from "#src/lumo/typing/types.ts";
import type { ChosenImpl, Clause, MethodDeclaration, Expression as SourceExpression } from "#src/lumo/syntax.ts";
import { builtinType, fail, modeOf, numberType, substitute } from "#src/lumo/typing/types.ts";
import { checkInlineMethods, checkSignature, fnRefusal, operationSignature } from "#src/lumo/typing/impls.ts";
import { receiving, settle } from "#src/lumo/typing/resolve.ts";
import { Environment } from "#src/lumo/typing/environment.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Requirement } from "#src/lumo/typing/resolve.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { bindParameters } from "#src/lumo/typing/signature-syntax.ts";
import { headOf } from "#src/lumo/typing/type-impls.ts";
import { visibleModules } from "#src/lumo/typing/impl-packages.ts";

type Inference = Readonly<InstanceType<typeof TypeInference>>;
// Where a with is written: its scope, the enclosing function's requirements and the withs around it, innermost first.
interface Around { readonly environment: Scope; readonly effects: readonly Type[]; readonly chosen?: Requirement["chosen"] }
// `abort` is the type an abort in a fn! fn of an impl that may abort ends its with with; elsewhere abort is an error.
// `condition` marks a condition's terms, whose calls may name their impls, and `result` is what `return` names in an ensures.
interface Context extends Around { readonly abort?: Type; readonly directAbort?: true; readonly abortRefused?: string; readonly condition?: true }
// The elaborator's own elaboration of an expression in a context, and the requirements it resolves once inference is
// Complete, in the order they are met.
interface Elaborating {
  readonly expression: (source: SourceExpression, context: Context, expected?: Type) => Expression;
  readonly requirements: () => Requirement[];
  readonly defer: (clauses: readonly Clause[], contracted: { readonly parameters: readonly Binding[]; readonly result: Type; readonly context: Context }, keep: (contract: Contract) => void) => void;
  readonly perform: (sources: readonly SourceExpression[], target: { readonly capability: CapabilityDefinition; readonly operation: CapabilityDefinition["operations"][number]; readonly self?: Type }, scene: { readonly loc: Loc; readonly context: Context; readonly expected: Type | undefined }) => Expression;
}

// The type a path before an impl's name names, `Option` or `util.Option`, when it names one rather than a module.
// A path of a module and a name in it, `util.Option`.
const qualifiedPath = 2;
const ownerOf = (path: readonly string[], environment: Scope): ImplDefinition["owner"] => {
  const [first, second] = [path.at(0) ?? "", path.at(1) ?? ""];
  if (path.length === qualifiedPath) { return environment.imported(first)?.enums.get(second); }
  return path.length === 1 && environment.imported(first) === undefined ? environment.enums.get(first) ?? builtinType(first, environment.inCore())?.name : undefined;
};
// The modules whose impls a path may name: any visible one for an impl a type holds, else this module and core, or the
// Module the path names.
const modulesFor = (path: readonly string[], owner: ImplDefinition["owner"], environment: Scope): readonly (Scope | undefined)[] => {
  if (owner !== undefined) { return visibleModules(environment); }
  if (path.length === 1) { return [environment, environment.options.prelude]; }
  return [path.length === qualifiedPath ? environment.imported(path.at(0) ?? "") : undefined];
};
// The named impl a path names: `descending` in this module or core, `util.descending` in a module it imports, or
// `Option.capture` and `util.Option.capture`, held by a type's type impl. An unnamed impl is known only by its hidden
// Name, which a with may not choose.
const namedImpl = ({ path, loc }: { readonly path: readonly string[]; readonly loc: Loc }, environment: Scope): ImplDefinition => {
  const name = path.at(-1) ?? "";
  const owner = ownerOf(path.slice(0, -1), environment);
  const modules = modulesFor(path, owner, environment);
  const impls = modules.flatMap((module) => module === undefined ? [] : [...module.impls.values()]).filter((impl) => impl.owner === owner);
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
  // A parameter only the instance names, E of `capture[E]() = Raise[E] abort Option[T]`, is fixed by the written instance.
  if (preset !== undefined) { inference.unify(substitute(impl.instance, preset), required[0], binding.loc); }
  const requirement: Requirement = { required, named: [impl], ...preset === undefined ? {} : { preset: [preset] }, allowed: around.effects, environment, loc: binding.loc, instances: [], chosen: around.chosen ?? [] };
  return { requirement, abort: impl.abort === undefined || preset === undefined ? undefined : substitute(impl.abort, preset) };
};

const checkWrittenHeader = ({ typeParameters, effects, parameters, loc }: MethodDeclaration): void => {
  if (typeParameters.length > 0 || effects.length > 0) { fail(loc, "an impl's fn takes no type parameters or effects"); }
  if (parameters.some((parameter) => parameter.mode !== "value")) { fail(loc, "an impl written in a with does not yet take mut or let parameters"); }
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
    const inner = { ...context, chosen: [requirement, ...context.chosen ?? []] };
    const head = abort === undefined ? undefined : headOf(this.inference.resolve(abort));
    const body = this.elaborating.expression(source.body, inner, head === undefined ? expected ?? abort : undefined);
    const result = abort === undefined ? body : this.aborting(body, inner, { abort, expected, loc: source.loc });
    return { ...this.node(source.loc, result.type), kind: "block", statements: [], result, chosen: requirement.instances };
  }
  // The scope of a with whose impl may abort has the impl's abort type, which its result has too unless it is captured.
  // Whether to capture depends on the result's head type, so it must be known; ! is never captured.
  // A with whose impl may abort: that impl's abort type, the slot around it, its scope and the instances it chose.
  private aborting(body: Expression, context: Context, scene: { readonly abort: Type; readonly expected: Type | undefined; readonly loc: Loc }): Expression {
    const resolved = this.inference.resolve(body.type);
    const head = headOf(this.inference.resolve(scene.abort));
    const bodyHead = headOf(resolved) ?? this.literalHead(resolved, head);
    if (head !== undefined && bodyHead === undefined && resolved.kind !== "never") { return fail(body.loc, "the result of a with whose impl may abort must have a known type, to know whether it is captured; annotate it"); }
    if (head !== undefined && bodyHead !== undefined && bodyHead !== head) { return this.captured(body, context, scene); }
    this.uncaptured(body.type, scene);
    return body;
  }
  // The head of a number literal not yet typed: the abort type's when it may become that type, as `1000` with abort i64,
  // Else none a type has.
  private literalHead(type: Type, head: ImplDefinition["owner"]): string | undefined {
    if (!this.inference.literals.numeric(type)) { return undefined; }
    const wanted = typeof head === "string" ? numberType(head) : undefined;
    return wanted !== undefined && this.inference.literals.accepts(type, wanted) ? wanted.name : "number";
  }
  // An uncaptured result has the abort type, and a result of ! takes it from the slot.
  private uncaptured(type: Type, { abort, expected, loc }: { readonly abort: Type; readonly expected: Type | undefined; readonly loc: Loc }): void {
    if (expected !== undefined) { this.inference.compatible(expected, abort, loc); }
    this.inference.compatible(abort, type, loc);
    if (this.inference.resolve(type).kind === "never") { this.inference.unify(abort, expected ?? type, loc); }
  }
  // A with whose result's head type differs from the impl's abort type R captures the result: its value is
  // `Capturable[R, B].pure(result)`, core's, so `{ with Raise[E] = Option.capture(); f() }` is `Option.some(f())` when f
  // Returns. The result is held in a hidden local that the operation takes.
  private captured(body: Expression, context: Context, { abort, expected, loc }: { readonly abort: Type; readonly expected: Type | undefined; readonly loc: Loc }): Expression {
    const { environment } = context;
    const capability = environment.options.prelude?.capabilities.get("Capturable") ?? environment.capabilities.get("Capturable") ?? fail(loc, "internal error: core has no Capturable");
    const operation = capability.operations.find((candidate) => candidate.name === "pure") ?? fail(loc, "internal error: core has no Capturable.pure");
    const binding = { kind: "local", name: "captured#", loc: body.loc, type: body.type } as const;
    environment.bindLocal(binding);
    const call = this.elaborating.perform([{ kind: "identifier", name: binding.name, loc: body.loc }], { capability, operation, self: abort }, { loc, context, expected });
    // The Capturable impl fixes R at once, so `match { with …; f() } { Result.ok(v) => v.… }` knows v's type.
    settle(this.elaborating.requirements().slice(-1), this.inference);
    return { ...this.node(loc, call.type), kind: "block", statements: [{ kind: "let", loc: body.loc, binding, value: body, slotMode: "computation" }], result: call };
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
    const inline = source.methods.map((method, index): InlineMethod => {
      checkWrittenHeader(method);
      const scope = new Environment(environment);
      const signature = scope.resolveSignature(method, scope);
      checkSignature(method, signature, instance);
      const parameters = bindParameters(method, signature, scope);
      // As in an impl, the operation's own effects are the fn's: the performer hands them.
      const inner = { environment: scope, ...receiving(operationSignature(instance, method.name)?.effects.slice(1) ?? [], context) };
      const body = this.elaborating.expression(method.body, { ...inner, ...method.aborts ? { abort, directAbort: true as const } : { abortRefused: fnRefusal(method, instance) } }, signature.result);
      this.inlineContract(method, { parameters, result: signature.result, context: { ...context, ...inner } }, (contract) => { inline[index] = { ...inline[index], contract }; });
      return { operation: method.name, signature, parameters, body, aborts: method.aborts, loc: method.loc };
    });
    return { requirement: { required: [instance], named: [{ name: undefined, global: "with", loc: source.loc, typeParameters: [], requirements: [], instance, methods: [], abort, inline }], allowed: context.effects, environment, loc: source.loc, instances: [], chosen: context.chosen ?? [] }, abort };
  }
  // The ensures of an impl's fn written in a with, which sees the names and requirements around the with, as its body does.
  private inlineContract({ ensures }: { readonly ensures?: readonly Clause[] }, { parameters, result, context: { environment, effects, chosen } }: Parameters<Elaborating["defer"]>[1], keep: (contract: Contract) => void): void {
    if (ensures !== undefined) { this.elaborating.defer(ensures, { parameters, result, context: { environment, effects, ...chosen === undefined ? {} : { chosen } } }, keep); }
  }
  // `abort v` ends the with that chose the impl with v, so it does not return.
  public abort(source: Extract<SourceExpression, { readonly kind: "abort" }>, context: Context): Expression {
    if (context.abort === undefined) { return fail(source.loc, `abort is written only in a fn! fn of an impl that may abort${context.abortRefused === undefined ? ": a named impl whose header ends in abort R, or one written in a with" : `; ${context.abortRefused}`}`); }
    const value = this.elaborating.expression(source.value, context, context.abort);
    const { environment } = context;
    const capability = environment.options.prelude?.capabilities.get("AbortWith") ?? environment.capabilities.get("AbortWith") ?? fail(source.loc, "internal error: core has no AbortWith");
    return { ...this.node(source.loc, { kind: "never" }), kind: "abort", value, capability, direct: context.directAbort === true };
  }
};

export { WithElaborator, namedImpl };
export type { Context };
