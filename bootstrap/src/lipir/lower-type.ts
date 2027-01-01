import type { CapDeclaration, KeyedType, Type, TypeDeclaration } from "#src/lipir/syntax.ts";
import type { CapabilityDeclaration, CapabilityInstance, Cases, EffectReference, Type as LtirType, TypeParameter } from "#src/syntax.ts";
import { evidenceName, inCapabilityOrder, isComputation, normalize } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { Declared } from "#src/lipir/types.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { declared } from "#src/lipir/types.ts";
import { dispatch } from "#src/syntax.ts";
import { isFloatName } from "#src/types/floats.ts";
import { isIntegerName } from "#src/types/integers.ts";
import { isTargetType } from "#src/types/target-types.ts";

// LTIR's types as LIPIR's (lipir.typ 값과 타입). A computation type becomes the type of what it returns, a function or
// Thunk the function value it is, and a handler the function that installs it; capture sets and capture variables go.

const builtins: ReadonlySet<string> = new Set(["String", "Block"]);

const written = (parameters: readonly TypeParameter[]): readonly string[] => parameters.map(({ name }) => name);

class TypeLowering {
  public readonly aliases: Aliases;

  private readonly cases: Cases<LtirType, Type> = {
    tag: (type) => ({ kind: "tag", value: type.value }),
    tuple: (type) => ({ kind: "record", items: this.list(type.items), ...type.labels && { labels: type.labels }, ...type.hidden && { hidden: type.hidden } }),
    union: (type) => ({ kind: "union", items: this.list(type.items) }),
    name: (type) => this.name(type),
    mu: (type) => ({ kind: "cell", name: type.name, body: this.lower(type.body) }),
    return: (type) => this.lower(type.value),
    // A thunk whose body may abort carries the mark on the fn! function it gives (typing/thunk.ts), so forcing one may abort.
    thunk: (type) => ({ kind: "fn", evidence: this.evidence(type.effects), parameters: [], result: this.lower(type.computation), aborts: type.aborts || this.givesAborting(type.computation) }),
    function: (type) => ({ kind: "fn", evidence: this.evidence(type.effects), parameters: [...type.effects.flatMap((effect) => effect.name === undefined ? [] : [this.cap(effect)]), ...type.parameters.map(({ type: item }) => this.parameter(item))], result: this.lower(type.result), aborts: type.aborts }),
    forall: (type) => {
      const parameters = written(type.parameters);
      return parameters.length === 0 ? this.lower(type.body) : { kind: "forall", parameters, body: this.lower(type.body) };
    },
    bundle: (type) => ({ kind: "keyed", entries: type.entries.map((entry) => ({ key: entry.tag, type: this.lower(entry.type) })) }),
    // A handler is installed with its with's boundary and the cell of its required evidence, and gives its caps' bundles.
    handler: (type) => ({ kind: "fn", evidence: this.evidence([]), parameters: [{ kind: "boundary", value: this.lower(type.result) }, { kind: "cell", body: { kind: "record", items: type.effects.map((effect) => this.cap(effect)) } }], result: { kind: "record", items: inCapabilityOrder(type.capabilities).map((instance) => this.cap(instance)) }, aborts: false }),
  };

  public constructor(aliases: Aliases) {
    this.aliases = aliases;
  }

  public lower(type: LtirType): Type {
    return dispatch(type, this.cases);
  }

  // A function parameter is one LTIR does not count: the function borrows it from its caller (lipir.typ 소유).
  public borrowed(type: LtirType): boolean {
    return normalize(this.aliases, type).kind === "function";
  }

  // A parameter of computation type is passed as a thunk, as the checker types it in the body.
  public parameter(type: LtirType): Type {
    return isComputation(this.aliases, type) ? { kind: "fn", evidence: this.evidence([]), parameters: [], result: this.lower(type), aborts: false } : this.lower(type);
  }

  public cap(instance: CapabilityInstance): Type {
    return { kind: "cap", name: instance.capability, args: (instance.args ?? []).map((item) => this.lower(item)) };
  }

  // The evidence record a function takes: its unnamed effects, by the key its callers hand them under.
  public evidence(effects: readonly EffectReference[]): Type {
    const entries = new Map(effects.flatMap((effect): readonly (readonly [string, KeyedType])[] => effect.name === undefined ? [[evidenceName(this.aliases, effect), { key: evidenceName(this.aliases, effect), type: this.cap(effect) }]] : []));
    return { kind: "keyed", entries: [...entries.values()], evidence: true };
  }

  // An operation's slot takes the performer's evidence and the operands, and the clause's abort leaves its with.
  public operation(type: LtirType): Type {
    const normal = normalize(this.aliases, type);
    if (normal.kind !== "function") {throw new Error("internal error: an operation that is no function");}
    return { kind: "fn", evidence: this.evidence(normal.effects), parameters: normal.parameters.map(({ type: item }) => this.parameter(item)), result: this.lower(normal.result), aborts: normal.aborts };
  }

  private givesAborting(computation: LtirType): boolean {
    const normal = normalize(this.aliases, computation);
    const body = normal.kind === "forall" ? normalize(this.aliases, normal.body) : normal;
    return body.kind === "function" && body.aborts;
  }

  private list(types: readonly LtirType[]): readonly Type[] {
    return types.map((item) => this.lower(item));
  }

  private name(type: Extract<LtirType, { readonly kind: "name" }>): Type {
    if (isIntegerName(type.name)) {return { kind: "int", name: type.name };}
    if (isFloatName(type.name)) {return { kind: "float", name: type.name };}
    if (builtins.has(type.name)) {return { kind: "builtin", name: type.name };}
    if (type.name === "!") {return { kind: "never" };}
    return this.aliases.has(type.name) || isTargetType(type.name) ? { kind: "named", name: type.name, args: type.args.map((item) => this.lower(item)) } : { kind: "var", name: type.name };
  }
}

const lowering = (program: TypedProgram): TypeLowering => new TypeLowering(new Map(program.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? [[declaration.name, { parameters: declaration.parameters, body: declaration.body }] as const] : [])));

const typeDeclarations = (program: TypedProgram, types: Readonly<TypeLowering>): readonly TypeDeclaration[] => program.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? [{ name: declaration.name, parameters: written(declaration.parameters), body: types.lower(declaration.body) }] : []);

const capDeclaration = (declaration: CapabilityDeclaration, types: Readonly<TypeLowering>): CapDeclaration => ({ name: declaration.name, parameters: written(declaration.parameters), operations: declaration.entries.map((entry) => ({ key: entry.tag, type: types.operation(entry.type) })) });

const capDeclarations = (program: TypedProgram, types: Readonly<TypeLowering>): readonly CapDeclaration[] => program.declarations.flatMap((declaration) => declaration.kind === "capabilityDeclaration" ? [capDeclaration(declaration, types)] : []);

// The program's types and caps as LIPIR declares them, with what the target says its types are (types/target-types.ts), and
// The lowering that refers to them.
const lowerDeclarations = (program: TypedProgram, actuals: readonly TypeDeclaration[] = []): { readonly lowering: TypeLowering; readonly types: readonly TypeDeclaration[]; readonly caps: readonly CapDeclaration[]; readonly declarations: Declared } => {
  const types = lowering(program);
  const lowered = { types: [...typeDeclarations(program, types), ...actuals], caps: capDeclarations(program, types) };
  return { lowering: types, ...lowered, declarations: declared(lowered) };
};

export { lowerDeclarations, written };
export type { TypeLowering };
