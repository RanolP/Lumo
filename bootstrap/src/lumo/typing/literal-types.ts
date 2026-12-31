import type { FloatType, IntegerType, Type, TypeParameter } from "#src/lumo/typing/types.ts";
import { defaultFloat } from "#src/types/floats.ts";

// The types of a function's number literals, each a type parameter until inference fixes it: a real literal's becomes a
// Float type, and an integer literal's an integer or a float type.
class LiteralTypes {
  private readonly all = new Set<TypeParameter>();
  private readonly reals = new Set<TypeParameter>();
  private readonly resolve: (type: Type) => Type;
  private readonly unfixed: (type: Type) => boolean;
  public constructor(resolve: (type: Type) => Type, unfixed: (type: Type) => boolean) { this.resolve = resolve; this.unfixed = unfixed; }

  public add(parameter: TypeParameter, real: boolean): void {
    this.all.add(parameter);
    if (real) { this.reals.add(parameter); }
  }
  // Whether the type is a number type or a number literal's type that inference has not fixed yet.
  public numeric(type: Type): boolean {
    const resolved = this.resolve(type);
    return resolved.kind === "integer" || resolved.kind === "float" || (this.unfixed(resolved) && this.isOf(this.all, type));
  }
  // Whether an unfixed type may become the given one: a number literal's only becomes a number type.
  public accepts(variable: Type, type: Type): boolean {
    if (type.kind === "integer") { return !this.isOf(this.reals, variable); }
    return type.kind === "float" || !this.isOf(this.all, variable);
  }
  // Whether fixing an unfixed type to the given one leaves a real literal the type it takes by default.
  public keepsDefault(variable: Type, type: Type): boolean {
    return (type.kind === "float" && type.name === defaultFloat) || !this.isOf(this.reals, variable);
  }
  // Each literal with the type it takes when nothing else fixes it: a real literal's decides for the integer literals that
  // Share its type, so those come first.
  public defaults(integer: IntegerType): readonly (readonly [TypeParameter, IntegerType | FloatType])[] {
    const integers = [...this.all].filter((literal) => !this.reals.has(literal));
    return [...[...this.reals].map((literal) => [literal, { kind: "float", name: defaultFloat }] as const), ...integers.map((literal) => [literal, integer] as const)];
  }
  // Whether a type is that of one of the literals.
  private isOf(literals: Readonly<ReadonlySet<TypeParameter>>, type: Type): boolean {
    const resolved = this.resolve(type);
    return [...literals].some((literal) => this.resolve(literal) === resolved);
  }
}

export { LiteralTypes };
