import type { CapabilityArgument, Comput, Declaration, FunctionDeclaration, Program as LmirProgram, Type } from "#src/syntax.ts";
import { atLocality, isComputation, typeKey } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { Program } from "#src/optimize/rules.ts";
import type { Term } from "#src/optimize/language.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { abortsOf } from "#src/types/equivalence.ts";
import { capabilityHead } from "#src/optimize/language.ts";
import { childrenOf } from "#src/scope/traverse.ts";
import { describeCapability } from "#src/types/describe.ts";

// R2 inlines a function whose body has at most this many terms, or whose body is one call of another global.
const smallBody = 16;

// A capture no program writes, placed on a type to see whether the type has anywhere to hold it.
const localityProbe = "$locality";

const isFunction = (declaration: Declaration): declaration is FunctionDeclaration => declaration.kind === "functionDeclaration";

const walk = (term: Term, visit: (term: Term) => void): void => {
  visit(term);
  for (const child of childrenOf(term)) { walk(child.node, visit); }
};

const termCount = (term: Term): number => {
  let count = 0;
  walk(term, () => { count += 1; });
  return count;
};

const callees = (term: Term, globals: Readonly<ReadonlySet<string>>): ReadonlySet<string> => {
  const found = new Set<string>();
  walk(term, (inner) => {
    if (inner.kind === "name" && globals.has(inner.name)) { found.add(inner.name); }
    if (inner.kind === "call" && inner.callee.kind === "name") { found.add(inner.callee.name); }
  });
  return found;
};

// The functions in a cycle of the call graph, mutual recursion included: Tarjan's strongly connected components.
class Components {
  readonly #edges: Readonly<ReadonlyMap<string, ReadonlySet<string>>>;
  readonly #index = new Map<string, number>();
  readonly #low = new Map<string, number>();
  readonly #stack: string[] = [];
  readonly #onStack = new Set<string>();
  readonly #cyclic = new Set<string>();

  public constructor(edges: Readonly<ReadonlyMap<string, ReadonlySet<string>>>) {
    this.#edges = edges;
  }

  public cyclic(): ReadonlySet<string> {
    for (const name of this.#edges.keys()) { if (!this.#index.has(name)) { this.#connect(name); } }
    return this.#cyclic;
  }

  #lower(name: string, bound: number): void {
    this.#low.set(name, Math.min(this.#low.get(name) ?? 0, bound));
  }

  #connect(name: string): void {
    this.#index.set(name, this.#index.size);
    this.#low.set(name, this.#index.get(name) ?? 0);
    this.#stack.push(name);
    this.#onStack.add(name);
    for (const next of this.#edges.get(name) ?? []) { this.#follow(name, next); }
    if (this.#low.get(name) === this.#index.get(name)) { this.#close(name); }
  }

  #follow(name: string, next: string): void {
    if (!this.#index.has(next)) {
      this.#connect(next);
      this.#lower(name, this.#low.get(next) ?? 0);
    } else if (this.#onStack.has(next)) { this.#lower(name, this.#index.get(next) ?? 0); }
  }

  #close(name: string): void {
    const component: string[] = [];
    for (let member = this.#stack.pop(); member !== undefined; member = member === name ? undefined : this.#stack.pop()) {
      this.#onStack.delete(member);
      component.push(member);
    }
    if (component.length > 1 || this.#edges.get(name)?.has(name) === true) { for (const member of component) { this.#cyclic.add(member); } }
  }
}

const capturesKinded = (declaration: FunctionDeclaration): boolean => declaration.typeParameters.some((parameter) => parameter.kindAnnotation !== undefined);

// Whether a written form names one of the type parameters, as a whole name: `Layout[_V0]` names _V0, not _V01.
const namesParameter = (written: string, parameters: Readonly<ReadonlySet<string>>): boolean => (written.match(/[\p{L}_$][\p{L}\p{N}_$#]*/gu) ?? []).some((name) => parameters.has(name));

// The capability arguments a term hands, none unless it is a call or a perform.
const handedArguments = (term: Term): readonly CapabilityArgument[] => {
  if (term.kind === "call") { return term.capabilityArguments; }
  return term.kind === "perform" ? term.capabilityArguments ?? [] : [];
};

// Whether a capability argument in the body writes a type parameter of the declaration. Inlining substitutes type
// Arguments into types, but a capability argument keeps its written forms as text, so one that names a type parameter
// Would name it in the caller, where it means nothing. `get[T]{Raise[Missing]: impl0}` hands nothing generic.
const handsGenericCapabilities = (declaration: FunctionDeclaration): boolean => {
  const parameters = new Set(declaration.typeParameters.map((parameter) => parameter.name));
  let found = false;
  walk(declaration.body, (inner) => {
    if (handedArguments(inner).some((argument) => namesParameter(argument.name, parameters) || namesParameter(argument.capability, parameters))) { found = true; }
  });
  return found;
};

// Whether the body is a single global call, the shape of a forwarder.
const forwards = (body: Comput): boolean => body.kind === "call" && body.callee.kind === "name";

interface Scene {
  readonly cyclic: Readonly<ReadonlySet<string>>;
  readonly aliases: Aliases;
}

// Why R2 can inline no call of the function, whatever its size, or undefined when it can. R2 let-binds each argument
// With return, which takes only a value: a parameter of function type stays a call.
type Refuses = (declaration: FunctionDeclaration, scene: Readonly<Scene>) => boolean;
const refusals: readonly (readonly [string, Refuses])[] = [
  ["it calls itself, directly or through other fns", (declaration, scene): boolean => scene.cyclic.has(declaration.name)],
  ["a parameter is a computation", (declaration, scene): boolean => declaration.parameters.some((parameter) => isComputation(scene.aliases, parameter.type))],
  ["it names an effect", (declaration): boolean => declaration.effects.some((effect) => effect.name !== undefined)],
  ["a type parameter has a kind", (declaration): boolean => capturesKinded(declaration)],
  ["it hands a capability whose written form names a type parameter", (declaration): boolean => handsGenericCapabilities(declaration)],
];
const refusal = (declaration: FunctionDeclaration, scene: Readonly<Scene>): string | undefined => refusals.find(([, refuses]) => refuses(declaration, scene))?.[0];

// #[inline(never)] refuses R2; #[inline] and #[inline(always)] lift the size limit.
const inlinable = (declaration: FunctionDeclaration, scene: Readonly<Scene>): boolean => declaration.inline !== "never" && refusal(declaration, scene) === undefined
  && (declaration.inline !== undefined || termCount(declaration.body) <= smallBody || forwards(declaration.body));

// No term that resolves a capability by written form without naming it: a call, a force, a cell built from Alloc, a
// Handler or a perform whose operation takes effects of its own.
const handable = (body: Comput, operations: Readonly<ReadonlyMap<string, readonly string[]>>): boolean => {
  let found = false;
  walk(body, (inner) => {
    const implicit = inner.kind === "call" || inner.kind === "force" || inner.kind === "thunk" || inner.kind === "roll" || inner.kind === "with" || inner.kind === "handler" || inner.kind === "function" || inner.kind === "bundle";
    if (implicit || (inner.kind === "perform" && (operations.get(`${inner.capability}\`${inner.tag}`)?.length ?? 1) > 0)) { found = true; }
  });
  return !found;
};

// The caps with an fn! operation, by name.
const abortingCaps = (program: LmirProgram, aliases: Aliases): ReadonlySet<string> => new Set(program.declarations.flatMap((declaration) => declaration.kind === "capabilityDeclaration" && declaration.entries.some((entry) => abortsOf(aliases, entry.type)) ? [declaration.name] : []));

// The written forms of the effects a fn may abort through, which a caller hands by the same forms; undefined when the
// Fn may abort another way too, through a parameter that holds what aborts.
const abortingEffects = (declaration: Readonly<FunctionDeclaration>, scene: { readonly aliases: Aliases; readonly aborting: Readonly<ReadonlySet<string>> }): readonly string[] | undefined => {
  if (declaration.parameters.some((parameter) => abortsOf(scene.aliases, parameter.type))) { return undefined; }
  return declaration.effects.filter((effect) => scene.aborting.has(effect.capability)).map((effect) => effect.name ?? describeCapability(effect));
};

const operationHeads = (type: Type): readonly string[] => type.kind === "function" || type.kind === "thunk" ? type.effects.map((effect) => capabilityHead(effect.capability)) : [];

// What the rules ask of the whole program: which globals they may inline or hand, and the effects callees and operations take.
// The program's type aliases and the functions in a recursive cycle.
const sceneOf = (program: LmirProgram): Scene => {
  const functions = program.declarations.filter(isFunction);
  const globals = new Set(functions.map((declaration) => declaration.name));
  const aliases: Aliases = new Map(program.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? [[declaration.name, { parameters: declaration.parameters, body: declaration.body }] as const] : []));
  return { cyclic: new Components(new Map(functions.map((declaration) => [declaration.name, callees(declaration.body, globals)]))).cyclic(), aliases };
};

const programOf = (program: LmirProgram, typed: TypedProgram): Program => {
  const functions = new Map(program.declarations.filter(isFunction).map((declaration) => [declaration.name, declaration]));
  const scene = sceneOf(program);
  const { aliases } = scene;
  const evidence = new Map(typed.declarations.flatMap((declaration) => declaration.kind === "functionDeclaration" ? [[declaration.name, declaration.evidenceKeys.map(capabilityHead)] as const] : []));
  const operations = new Map(program.declarations.flatMap((declaration) => declaration.kind === "capabilityDeclaration" ? declaration.entries.map((entry) => [`${declaration.name}\`${entry.tag}`, operationHeads(entry.type)] as const) : []));
  const aborting = abortingCaps(program, aliases);
  return {
    inlinable: (name): FunctionDeclaration | undefined => {
      const declaration = functions.get(name);
      return declaration !== undefined && inlinable(declaration, scene) ? declaration : undefined;
    },
    handable: (name): boolean => {
      const declaration = functions.get(name);
      return declaration !== undefined && handable(declaration.body, operations);
    },
    always: (name) => functions.get(name)?.inline === "always",
    abortingEffects: (name): readonly string[] | undefined => {
      const declaration = functions.get(name);
      return declaration === undefined ? undefined : abortingEffects(declaration, { aliases, aborting });
    },
    calleeEffects: (name) => evidence.get(name),
    holdsLocality: (type) => typeKey(aliases, atLocality(aliases, type, [localityProbe])) !== typeKey(aliases, type),
    operationEffects: (capability, tag) => operations.get(`${capability}\`${tag}`) ?? [],
  };
};

// Each #[inline(always)] fn R2 cannot inline, with why.
const alwaysRefusals = (program: LmirProgram): readonly (readonly [FunctionDeclaration, string])[] => {
  const scene = sceneOf(program);
  return program.declarations.filter(isFunction).flatMap((declaration) => {
    const reason = declaration.inline === "always" ? refusal(declaration, scene) : undefined;
    return reason === undefined ? [] : [[declaration, reason] as const];
  });
};

export { alwaysRefusals, isFunction, programOf, walk };
