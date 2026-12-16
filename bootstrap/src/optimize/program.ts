import type { Capture, Comput, Declaration, FunctionDeclaration, Program as LmirProgram } from "#src/syntax.ts";
import { EGraph, freshSlot } from "#src/egraph/egraph.ts";
import { Encoder, effectsScope, emptyScope } from "#src/optimize/encode.ts";
import type { Encoding, OperationSignature } from "#src/optimize/encode.ts";
import { atLocality, isComputation, sameType } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { Program } from "#src/optimize/rules.ts";
import type { Term } from "#src/optimize/language.ts";
import { childrenOf } from "#src/scope/traverse.ts";
import { language } from "#src/optimize/language.ts";

// R2 inlines a function whose body has at most this many terms, or whose body is one call of another global.
const smallBody = 16;

// A capture no program writes and no checker opens, as scopes count from 1, placed on a type to see whether the type has
// Anywhere to hold it.
const localityProbe: Capture = { kind: "scope", scope: 0, loc: { line: 0, column: 0 } };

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
  // A type's capture set names a capability variable by text, which inlining would have to rename in every type.
  ["it names an effect", (declaration): boolean => declaration.effects.some((effect) => effect.name !== undefined)],
  ["a type parameter has a kind", (declaration): boolean => capturesKinded(declaration)],
];
const refusal = (declaration: FunctionDeclaration, scene: Readonly<Scene>): string | undefined => refusals.find(([, refuses]) => refuses(declaration, scene))?.[0];

// #[inline(never)] refuses R2; #[inline] and #[inline(always)] lift the size limit.
const inlinable = (declaration: FunctionDeclaration, scene: Readonly<Scene>): boolean => declaration.inline !== "never" && refusal(declaration, scene) === undefined
  && (declaration.inline !== undefined || termCount(declaration.body) <= smallBody || forwards(declaration.body));

// The effects each operation takes, by cap and tag, over the cap's type parameters.
const operationsOf = (program: LmirProgram): ReadonlyMap<string, OperationSignature> => new Map(program.declarations.flatMap((declaration) => declaration.kind === "capabilityDeclaration" ? declaration.entries.map((entry) => [`${declaration.name}\`${entry.tag}`, { parameters: declaration.parameters.map((parameter) => parameter.name), effects: entry.type.kind === "function" || entry.type.kind === "thunk" ? entry.type.effects : [] }] as const) : []));

// Whether every capability the body uses is one the encoder makes a slot, so inlining it renames them all; and
// Whether it builds a heap cell, which takes the variable the name Alloc is where it is built.
const explicitBody = (declaration: Readonly<FunctionDeclaration>, encoding: Encoding): boolean => {
  let hidden = false;
  const scope = effectsScope({ ...emptyScope, value: new Map(declaration.parameters.map((parameter) => [parameter.name, freshSlot()] as const)) }, declaration.effects.map((effect) => [effect, freshSlot()] as const));
  new Encoder(new EGraph(language), { ...encoding, opaque: (): void => { hidden = true; } }).term(declaration.body, scope);
  return !hidden;
};
const buildsCells = (body: Comput): boolean => {
  let found = false;
  walk(body, (inner) => { if (inner.kind === "thunk" || inner.kind === "handler" || (inner.kind === "roll" && inner.value.kind !== "tag")) { found = true; } });
  return found;
};

// What the rules ask of the whole program: which globals they may inline or hand, and the effects callees and operations take.
// The program's type aliases and the functions in a recursive cycle.
const sceneOf = (program: LmirProgram): Scene => {
  const functions = program.declarations.filter(isFunction);
  const globals = new Set(functions.map((declaration) => declaration.name));
  const aliases: Aliases = new Map(program.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? [[declaration.name, { parameters: declaration.parameters, body: declaration.body }] as const] : []));
  return { cyclic: new Components(new Map(functions.map((declaration) => [declaration.name, callees(declaration.body, globals)]))).cyclic(), aliases };
};

const programOf = (program: LmirProgram): Program => {
  const functions = new Map(program.declarations.filter(isFunction).map((declaration) => [declaration.name, declaration]));
  const scene = sceneOf(program);
  const { aliases } = scene;
  const operations = operationsOf(program);
  const encoding: Encoding = { signature: (name) => functions.get(name), operation: (capability, tag) => operations.get(`${capability}\`${tag}`) };
  const explicit = new Map<string, boolean>();
  return {
    inlinable: (name): FunctionDeclaration | undefined => {
      const declaration = functions.get(name);
      return declaration !== undefined && inlinable(declaration, scene) ? declaration : undefined;
    },
    explicit: (name): boolean => {
      const declaration = functions.get(name);
      if (declaration === undefined) { return false; }
      const known = explicit.get(name) ?? explicitBody(declaration, encoding);
      explicit.set(name, known);
      return known;
    },
    buildsCells: (name): boolean => { const declaration = functions.get(name); return declaration === undefined || buildsCells(declaration.body); },
    always: (name) => functions.get(name)?.inline === "always",
    encoding,
    holdsLocality: (type) => !sameType(aliases, atLocality(aliases, type, [localityProbe]), type),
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
