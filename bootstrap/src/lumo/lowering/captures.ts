import type { Argument, Binding, ElaboratedFunction, Expression, Pattern } from "#src/lumo/typing/elaborated.ts";
import type { EnumDefinition, FunctionType, Type, TypeParameter } from "#src/lumo/typing/types.ts";
import { modeOf, substitute } from "#src/lumo/typing/types.ts";
import type { Cases } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";
import { unreachable } from "#src/diagnostic.ts";

type Dependencies = Readonly<ReadonlyMap<Binding, readonly Binding[]>>;
type Bound = Readonly<ReadonlyMap<Binding, readonly string[]>>;
interface CallValues {
  // The call's arguments, with named functions wrapped where a fn parameter takes them.
  readonly args: readonly Argument[];
  // The captures each of the callee's type parameters takes, and those of each wrapping closure's parameters.
  readonly typeCaptures: ReadonlyMap<TypeParameter, readonly string[]>;
  readonly bound: Bound;
}
interface Lowering {
  // The captures an expression holds once the given parameters hold theirs.
  readonly captures: (expression: Expression, bound: Bound) => readonly string[];
  readonly fresh: (name: string) => string;
}

const reference = (binding: Binding, loc: Binding["loc"]): Expression => ({ kind: "reference", loc, binding, type: binding.type, mode: modeOf(binding.type) });

// The closures a call passes to its fn parameters, which take the captures those parameters give.
const passedClosures = new WeakSet<Expression>();
const merge = (items: readonly (readonly Binding[])[]): readonly Binding[] => [...new Set(items.flat())];
const references = (type: Type): readonly EnumDefinition[] => {
  switch (type.kind) {
    case "tuple": { return type.elements.flatMap(references); }
    case "enum": { return [type.definition, ...type.arguments.flatMap(references)]; }
    case "box": { return references(type.type); }
    case "function": { return [...type.parameters.flatMap(references), ...references(type.result)]; }
    case "integer": case "primitive": case "unit": case "never": case "parameter": case "capability": { return []; }
    default: { return unreachable(type); }
  }
};
export const patternBindings = (pattern: Pattern): readonly Binding[] => {
  switch (pattern.kind) {
    case "wildcard": { return []; }
    case "binding": { return [pattern.binding]; }
    case "tuple": case "variant": { return pattern.fields.flatMap(patternBindings); }
    default: { return unreachable(pattern); }
  }
};

export const reaches = (definition: EnumDefinition, target: EnumDefinition, visited: Readonly<ReadonlySet<EnumDefinition>> = new Set()): boolean => {
  if (visited.has(definition)) { return false; }
  const nested = new Set([...visited, definition]);
  return definition.variants.some((variant) => variant.fields.some((field) => references(field.type).some((next) => next === target || reaches(next, target, nested))));
};

// Whether an enum reaches itself through its fields: its values with fields are heap cells.
export const isRecursive = (definition: EnumDefinition): boolean => reaches(definition, definition);

// Whether a value of the type holds a heap cell: a box, or a value of a recursive enum. Such a value captures what it
// Was built with, and the Alloc that built it (ltir.typ 셀 할당).
export const containsCell = (type: Type, visited: Readonly<ReadonlySet<EnumDefinition>> = new Set()): boolean => {
  switch (type.kind) {
    case "tuple": { return type.elements.some((element) => containsCell(element, visited)); }
    case "box": { return true; }
    case "enum": {
      const replacements = new Map(type.definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
      const nested = new Set([...visited, type.definition]);
      return isRecursive(type.definition) || !visited.has(type.definition) && type.definition.variants.some((variant) => variant.fields.some((field) => containsCell(substitute(field.type, replacements), nested)));
    }
    case "function": case "integer": case "primitive": case "unit": case "never": case "parameter": case "capability": { return false; }
    default: { return unreachable(type); }
  }
};

// A parameter holds a cell when its type does or, for a fn parameter, when what it returns does; each takes a capture variable.
export const holdsCell = (type: Type): boolean => containsCell(type) || (type.kind === "function" && containsCell(type.result));

// Only a closure passed to a fn parameter may take or return a box: the parameter gives its box parameters their captures.
export const passedToParameter = (closure: Expression): boolean => passedClosures.has(closure);

export const CaptureAnalysis = class {
  private readonly functions: ReadonlyMap<Binding, ElaboratedFunction>;
  private readonly active = new Set<Binding>();
  private readonly results = new Map<Binding, readonly Binding[]>();
  public constructor(functions: readonly ElaboratedFunction[]) { this.functions = new Map(functions.map((fn) => [fn.binding, fn])); }
  // The parameters a function's result holds. A recursive call takes what is known so far, and the function is analysed
  // Again until that stops growing.
  public result(fn: ElaboratedFunction): readonly Binding[] {
    const known = this.results.get(fn.binding) ?? [];
    if (this.active.has(fn.binding)) { return known; }
    this.active.add(fn.binding);
    const result = this.expression(fn.body, new Map());
    this.active.delete(fn.binding);
    this.results.set(fn.binding, result);
    return result.every((binding) => known.includes(binding)) ? result : this.result(fn);
  }
  // The values a closure holds from where it is made: those its body names and does not bind, but global functions.
  public static held(closure: Pick<Extract<Expression, { readonly kind: "closure" }>, "parameters" | "body">): readonly Binding[] {
    const bound = new Set(closure.parameters);
    return CaptureAnalysis.references(closure.body, bound).filter((binding) => !bound.has(binding) && binding.kind !== "function");
  }
  private block(expression: Extract<Expression, { readonly kind: "block" }>, scope: Dependencies): readonly Binding[] {
    const local = new Map(scope);
    for (const statement of expression.statements) {
      if (statement.kind === "let") { local.set(statement.binding, this.expression(statement.value, local)); }
    }
    return expression.result === undefined ? [] : this.expression(expression.result, local);
  }
  private call(expression: Extract<Expression, { readonly kind: "call" }>, scope: Dependencies): readonly Binding[] {
    if (!containsCell(expression.type) && expression.type.kind !== "parameter") { return []; }
    const fn = expression.callee.kind === "reference" ? this.functions.get(expression.callee.binding) : undefined;
    // A handler may return any argument of the operation it handles.
    if (expression.callee.kind === "reference" && expression.callee.binding.kind === "operation") { return merge(expression.arguments.map((argument) => this.expression(argument.expression, scope))); }
    // An indirect call's body is unknown, so its result may hold whatever the callee or any argument holds.
    if (fn === undefined) { return merge([this.expression(expression.callee, scope), ...expression.arguments.map((argument) => this.expression(argument.expression, scope))]); }
    const returned = new Set(this.result(fn));
    return merge(expression.arguments.flatMap((argument, index) => returned.has(fn.parameters[index]) ? [this.expression(argument.expression, scope)] : []));
  }
  private static references(expression: Expression, bound: Readonly<Set<Binding>>): readonly Binding[] {
    const closureReferences = (closure: Extract<Expression, { readonly kind: "closure" }>): readonly Binding[] => {
      for (const parameter of closure.parameters) { bound.add(parameter); }
      return CaptureAnalysis.references(closure.body, bound);
    };
    const cases: Cases<Expression, readonly Binding[]> = {
      reference: (node) => [node.binding],
      unit: () => [], integer: () => [], string: () => [],
      closure: (node) => closureReferences(node),
      call: (node) => merge([CaptureAnalysis.references(node.callee, bound), ...node.arguments.map((argument) => CaptureAnalysis.references(argument.expression, bound))]),
      tuple: (node) => merge(node.fields.map((field) => CaptureAnalysis.references(field.expression, bound))),
      variant: (node) => merge(node.fields.map((field) => CaptureAnalysis.references(field.expression, bound))),
      block: (node) => merge([...node.statements.map((statement) => {
        if (statement.kind === "let") { bound.add(statement.binding); return CaptureAnalysis.references(statement.value, bound); }
        return CaptureAnalysis.references(statement.expression, bound);
      }), ...(node.result === undefined ? [] : [CaptureAnalysis.references(node.result, bound)])]),
      match: (node) => merge([CaptureAnalysis.references(node.subject, bound), ...node.arms.map((arm) => {
        const local = new Set([...bound, ...patternBindings(arm.pattern)]);
        return CaptureAnalysis.references(arm.body, local).filter((binding) => !local.has(binding));
      })]),
      add: (node) => merge([CaptureAnalysis.references(node.left, bound), CaptureAnalysis.references(node.right, bound)]),
      assign: (node) => CaptureAnalysis.references(node.value, bound),
      abort: (node) => CaptureAnalysis.references(node.value, bound),
    };
    return dispatch(expression, cases);
  }
  public expression(expression: Expression, scope: Dependencies): readonly Binding[] {
    const cases: Cases<Expression, readonly Binding[]> = {
      reference: (node) => scope.get(node.binding) ?? (node.binding.kind === "function" ? [] : [node.binding]),
      integer: () => [], string: () => [], unit: () => [],
      block: (node) => this.block(node, scope),
      tuple: (node) => merge(node.fields.map((field) => this.expression(field.expression, scope))),
      variant: (node) => merge(node.fields.map((field) => this.expression(field.expression, scope))),
      call: (node) => this.call(node, scope),
      closure: (node) => merge(CaptureAnalysis.held(node).map((binding) => scope.get(binding) ?? [binding])),
      match: (node) => {
        const subject = this.expression(node.subject, scope);
        return merge(node.arms.map((arm) => this.expression(arm.body, new Map([...scope, ...patternBindings(arm.pattern).map((binding): [Binding, readonly Binding[]] => [binding, subject])]))));
      },
      add: (node) => merge([this.expression(node.left, scope), this.expression(node.right, scope)]),
      assign: () => [], abort: () => [],
    };
    return dispatch(expression, cases);
  }
};

// A named function whose type holds a box has an LMIR type unlike the fn type a fn parameter gives it: it binds the caps
// Its result captures, or takes a capture variable per box parameter. Passed to a fn parameter, it is wrapped in a closure
// Of the parameter's type that calls it: `apply(40, adder)` passes `fn(arg) = adder(arg)`.
export const wraps = ({ expression, slotType }: Argument): boolean => expression.kind === "reference" && expression.binding.kind === "function" && slotType.kind === "function" && expression.type.kind === "function" && expression.type.typeParameters.length === 0 && [...expression.type.parameters, expression.type.result].some((part) => containsCell(part));
export const wrapped = (argument: Argument, fresh: Lowering["fresh"]): Expression => {
  const { expression, slotType } = argument;
  if (!wraps(argument) || slotType.kind !== "function") { return expression; }
  const { loc } = expression;
  const parameters = slotType.parameters.map((type): Binding => ({ kind: "parameter", loc, name: fresh("arg"), type }));
  const args = parameters.map((parameter): Argument => ({ expression: reference(parameter, loc), slotType: parameter.type, slotMode: modeOf(parameter.type) }));
  const body: Expression = { kind: "call", loc, mode: modeOf(slotType.result), type: slotType.result, callee: expression, typeArguments: [], arguments: args, instances: [] };
  return { kind: "closure", loc, mode: modeOf(slotType), type: slotType, signature: slotType, parameters, body };
};

// A call's argument values and the captures of its type arguments. A parameter typed as a type parameter gives it the
// Argument's captures; a type parameter only a fn parameter returns, as U in `f: fn(T) -> U`, takes the captures of what
// The closure passed there returns. A closure passed to a fn parameter takes the captures its parameters' types give.
export const callValues = (signature: FunctionType, sources: readonly Argument[], lowering: Lowering): CallValues => {
  const args: readonly Argument[] = sources.map((argument) => ({ ...argument, expression: wrapped(argument, lowering.fresh) }));
  for (const [index, argument] of args.entries()) { if (argument.expression.kind === "closure" && signature.parameters[index].kind === "function") { passedClosures.add(argument.expression); } }
  const direct = new Map(signature.typeParameters.map((parameter) => [parameter, [...new Set(args.flatMap((argument, index) => signature.parameters[index] === parameter ? lowering.captures(argument.expression, new Map()) : []))]]));
  const of = (type: Type): readonly string[] => type.kind === "parameter" ? direct.get(type) ?? [] : [];
  const bound = new Map(args.flatMap((argument, index) => {
    const slot = signature.parameters[index];
    return argument.expression.kind === "closure" && slot.kind === "function" ? argument.expression.parameters.map((parameter, position): readonly [Binding, readonly string[]] => [parameter, of(slot.parameters[position])]) : [];
  }));
  const returned = (parameter: TypeParameter): readonly string[] => args.flatMap((argument, index) => {
    const slot = signature.parameters[index];
    return slot.kind === "function" && slot.result === parameter && argument.expression.kind === "closure" ? lowering.captures(argument.expression.body, bound) : [];
  });
  return { args, bound, typeCaptures: new Map(signature.typeParameters.map((parameter) => [parameter, [...new Set([...of(parameter), ...returned(parameter)])]])) };
};
