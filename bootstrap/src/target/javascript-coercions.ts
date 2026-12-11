import type { Annotation, JavaScriptTypes, PointerWidth } from "#src/target/javascript-types.ts";
import { alternatives, isSubtype } from "#src/lipir/subtype.ts";
import { expand, unfold } from "#src/lipir/types.ts";
import { freeTypeVariables, generics } from "#src/target/javascript-types.ts";
import type { Declared } from "#src/lipir/types.ts";
import { JavaScriptTailEncoding } from "#src/target/javascript-tail-encoding.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { integerLiteral } from "#src/target/javascript-runtime.ts";
import { sumTag } from "#src/target/sum-types.ts";
import { targetInteger } from "#src/types/integers.ts";

interface Pair { readonly from: Type; readonly to: Type }
interface Rendering { readonly annotate: Annotation; readonly types: Readonly<JavaScriptTypes>; readonly pointerWidth: PointerWidth }

const pairKey = ({ from, to }: Pair): string => JSON.stringify([from, to]);
const value = "$ltir_value";

interface Discriminant { readonly tag: string; readonly length?: number }

const discriminant = (type: Type): Discriminant | undefined => {
  const tag = sumTag(type);
  return tag === undefined ? undefined : { tag, length: type.kind === "record" ? type.items.length : undefined };
};

const tagged = ({ tag, length }: Discriminant, operand: string): string => length === undefined ? `${operand} === ${JSON.stringify(tag)}` : `Array.isArray(${operand}) && ${operand}.length === ${length} && ${operand}[0] === ${JSON.stringify(tag)}`;

// LIPIR permits numeral tags as subtypes of integers. JavaScript has distinct representations for them.
class JavaScriptCoercions {
  private readonly declarations: Declared;
  private readonly rendering: Rendering;
  private readonly tailEncoding: JavaScriptTailEncoding;
  private readonly converters = new Map<string, { readonly name: string; readonly text: string }>();
  private readonly tests = new Map<string, { readonly name: string; readonly text: string }>();

  public constructor(declarations: Readonly<Declared>, rendering: Readonly<Rendering>) {
    this.declarations = declarations;
    this.rendering = rendering;
    this.tailEncoding = new JavaScriptTailEncoding(declarations, rendering);
  }

  public definitions(): readonly string[] {
    return [...[...this.tests.values(), ...this.converters.values()].map(({ text }) => text), ...this.tailEncoding.definitions()];
  }

  public tailArguments(from: Type, to: Type, convert: string): string {
    const { annotate, types } = this.rendering;
    const raw = (type: Type): string => `$ltir_RawStep<$ltir_Raw<${types.type(type)}>>`;
    const widen = `(${value}${annotate(() => `: ${raw(from)}`)})${annotate(() => `: ${raw(to)}`)} => ${value}`;
    const encode = freeTypeVariables(to).length === 0 ? `, ${this.tailEncoding.encoder(to)}` : "";
    return `${convert}, ${widen}${encode}`;
  }

  public target(from: Type, to: Type, seen: Readonly<ReadonlySet<string>> = new Set()): Type {
    if (expand(this.declarations, to).kind !== "union") { return to; }
    const candidates = alternatives(this.declarations, to).filter((item) => isSubtype(this.declarations, from, item));
    return candidates.find((item) => !this.changes({ from, to: item }, seen)) ?? candidates.at(0) ?? to;
  }

  public converter(from: Type, to: Type): string | undefined {
    if (!this.changes({ from, to }, new Set())) { return undefined; }
    const target = expand(this.declarations, this.target(from, to));
    return target.kind === "int" ? this.integer(from, target.name) : this.named({ from, to });
  }

  private integer(from: Type, type: string): string {
    const { pointerWidth } = this.rendering;
    for (const item of alternatives(this.declarations, from)) {
      if (item.kind === "tag") { integerLiteral(item.value, type, pointerWidth); }
    }
    return targetInteger(type, pointerWidth).endsWith("64") ? "BigInt" : "Number";
  }

  private changes(pair: Pair, seen: Readonly<ReadonlySet<string>>): boolean {
    if (JSON.stringify(pair.from) === JSON.stringify(pair.to)) { return false; }
    const key = pairKey(pair);
    if (seen.has(key)) { return false; }
    const next = new Set([...seen, key]);
    const from = expand(this.declarations, pair.from);
    if (from.kind === "union") { return from.items.some((item) => this.changes({ from: item, to: pair.to }, next)); }
    return this.changesShape({ from, to: expand(this.declarations, this.target(from, pair.to, next)) }, next);
  }

  private changesShape({ from, to }: Pair, seen: Readonly<ReadonlySet<string>>): boolean {
    if (from.kind === "tag") { return to.kind === "int"; }
    if (from.kind === "cell" && to.kind === "cell") { return this.changes({ from: unfold(from), to: unfold(to) }, seen); }
    if (from.kind !== "record" || to.kind !== "record") { return false; }
    return from.items.some((item, index) => this.changes({ from: item, to: to.items[index] }, seen));
  }

  // Reserve a name before rendering children. A recursive field calls back into this converter.
  private named(pair: Pair): string {
    const key = pairKey(pair);
    const parameters = [...new Set([...freeTypeVariables(pair.from), ...freeTypeVariables(pair.to)])];
    const generic = this.rendering.annotate(() => generics(parameters));
    const known = this.converters.get(key);
    if (known !== undefined) { return `${known.name}${generic}`; }
    const name = `$ltir_convert_${this.converters.size}`;
    this.converters.set(key, { name, text: "" });
    this.converters.set(key, { name, text: this.definition(pair, `${name}${generic}`) });
    return `${name}${generic}`;
  }

  private definition(pair: Pair, head: string): string {
    const { annotate, types } = this.rendering;
    const signature = `(${value}${annotate(() => `: ${types.type(pair.from)}`)})${annotate(() => `: ${types.type(pair.to)}`)}`;
    return `function ${head}${signature} { ${this.body(pair)} }`;
  }

  private body(pair: Pair): string {
    const from = expand(this.declarations, pair.from);
    if (from.kind === "union") { return this.branches(from, pair.to); }
    const to = expand(this.declarations, this.target(from, pair.to));
    if (from.kind === "cell" && to.kind === "cell") { return `return ${this.apply({ from: unfold(from), to: unfold(to) }, value)};`; }
    if (from.kind === "record" && to.kind === "record") {
      return `return [${from.items.map((item, index) => this.apply({ from: item, to: to.items[index] }, `${value}[${index}]`)).join(", ")}];`;
    }
    const integer = from.kind === "tag" && to.kind === "int" ? integerLiteral(from.value, to.name, this.rendering.pointerWidth) : value;
    return `return ${integer};`;
  }

  private apply({ from, to }: Pair, operand: string): string {
    const convert = this.converter(from, to);
    return convert === undefined ? operand : `${convert}(${operand})`;
  }

  private branches(from: Type, to: Type): string {
    const { annotate, types } = this.rendering;
    const alternativesOfFrom = alternatives(this.declarations, from);
    const cases = alternativesOfFrom.flatMap((branch) => {
      const pair = { from: branch, to };
      if (!this.changes(pair, new Set())) { return []; }
      const input = annotate(() => `: ${types.type(from)}`);
      const narrowed = annotate(() => `: $case is ${types.type(branch)}`);
      const test = this.branchTest(branch, alternativesOfFrom, "$case");
      return [`if ((($case${input})${narrowed} => ${test})(${value})) { ${this.body(pair)} }`];
    });
    return `${cases.join(" ")} return ${value};`;
  }

  // Prefer a unique outer tag. Equal outer tags can require testing a recursive field to distinguish the branches.
  private branchTest(branch: Type, siblings: readonly Type[], operand: string): string {
    const tag = discriminant(branch);
    if (tag === undefined) { return this.test(branch, operand); }
    const distinct = siblings.filter((item) => item !== branch).every((other) => {
      const shape = discriminant(other);
      return shape !== undefined && (shape.tag !== tag.tag || shape.length !== tag.length);
    });
    return distinct ? tagged(tag, operand) : this.test(branch, operand);
  }

  private test(type: Type, operand: string): string {
    if (type.kind !== "named" && type.kind !== "cell") { return this.shapeTest(type, operand); }
    const key = JSON.stringify(type);
    const known = this.tests.get(key);
    if (known !== undefined) { return `${known.name}(${operand})`; }
    const name = `$ltir_test_shape_${this.tests.size}`;
    this.tests.set(key, { name, text: "" });
    this.tests.set(key, { name, text: this.shapeDefinition(name, type) });
    return `${name}(${operand})`;
  }

  private shapeDefinition(name: string, type: Type): string {
    const { annotate } = this.rendering;
    return `function ${name}(${value}${annotate(() => ": unknown")})${annotate(() => ": boolean")} { return ${this.shapeTest(expand(this.declarations, type), value)}; }`;
  }

  private shapeTest(type: Type, operand: string): string {
    if (type.kind === "record") {
      return [`Array.isArray(${operand})`, `${operand}.length === ${type.items.length}`, ...type.items.map((item, index) => this.test(item, `${operand}[${index}]`))].join(" && ");
    }
    if (type.kind === "union") { return `(${type.items.map((item) => this.test(item, operand)).join(" || ")})`; }
    if (type.kind === "cell") { return this.test(unfold(type), operand); }
    return this.atom(type, operand);
  }

  private atom(type: Exclude<Type, { readonly kind: "record" | "union" | "cell" }>, operand: string): string {
    switch (type.kind) {
      case "tag": { return `${operand} === ${JSON.stringify(type.value)}`; }
      case "int": { return `typeof ${operand} === ${targetInteger(type.name, this.rendering.pointerWidth).endsWith("64") ? '"bigint"' : '"number"'}`; }
      case "builtin": { return type.name === "String" ? `typeof ${operand} === "string"` : "true"; }
      case "never": { return "false"; }
      case "boundary": case "cap": case "fn": case "forall": case "hole": case "keyed": case "named": case "token": case "var": { return "true"; }
      default: { return type satisfies never; }
    }
  }
}

export { JavaScriptCoercions };
