import type { Annotation, JavaScriptTypes, PointerWidth } from "#src/target/javascript-types.ts";
import type { Declared, Of } from "#src/lipir/types.ts";
import { JavaScriptLayout, headTag } from "#src/target/javascript-layout.ts";
import { alternatives, isSubtype } from "#src/lipir/subtype.ts";
import { expand, orderedKeyedEntries, unfold } from "#src/lipir/types.ts";
import { freeTypeVariables, generics } from "#src/target/javascript-types.ts";
import { numberFunction, numberLiteral } from "#src/target/javascript-literal.ts";
import { JavaScriptTailEncoding } from "#src/target/javascript-tail-encoding.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { sumTag } from "#src/target/sum-types.ts";

interface Pair<Item extends Type = Type> { readonly from: Item; readonly to: Item }
// `kept` is the code of a value of a type that has one holder more.
interface Rendering { readonly annotate: Annotation; readonly types: Readonly<JavaScriptTypes>; readonly pointerWidth: PointerWidth; readonly kept: (code: string, type: Type) => string }

const pairKey = ({ from, to }: Pair): string => JSON.stringify([from, to]);
const value = "$ltir_value";

// Tuple slots belong to their record's layout, even when the callee reads only a subset of its requirements.
const evidenceIndices = (from: Of<"keyed">, to: Of<"keyed">): readonly number[] => {
  const positions = new Map(orderedKeyedEntries(from.entries).map(({ key }, index) => [key, index]));
  return orderedKeyedEntries(to.entries).map(({ key }) => {
    const index = positions.get(key);
    if (index === undefined) { throw new Error(`internal error: no evidence supplied for ${key}`); }
    return index;
  });
};


// LIPIR permits numeral tags as subtypes of integers. JavaScript has distinct representations for them.
class JavaScriptCoercions {
  private readonly declarations: Declared;
  private readonly rendering: Rendering;
  private readonly tailEncoding: JavaScriptTailEncoding;
  private readonly converters = new Map<string, { readonly name: string; readonly text: string }>();
  private readonly tests = new Map<string, { readonly name: string; readonly text: string }>();
  public adaptsAbort = false;

  public constructor(declarations: Readonly<Declared>, rendering: Readonly<Rendering>) {
    this.declarations = declarations;
    this.rendering = rendering;
    this.tailEncoding = new JavaScriptTailEncoding(declarations, rendering);
  }

  public get layout(): Readonly<JavaScriptLayout> { return this.rendering.types.layout; }

  public definitions(): readonly string[] {
    return [...[...this.tests.values(), ...this.converters.values()].map(({ text }) => text), ...this.tailEncoding.definitions()];
  }

  public tailArguments(from: Type, to: Type, convert: string): string {
    if (this.changes({ from, to }, new Set(), false)) { return convert; }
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
    return target.kind === "int" || target.kind === "float" ? this.number(from, target) : this.named({ from, to });
  }

  private number(from: Type, type: Of<"int" | "float">): string {
    const { pointerWidth } = this.rendering;
    for (const item of alternatives(this.declarations, from)) {
      if (item.kind === "tag") { numberLiteral(item.value, type.name, pointerWidth); }
    }
    return numberFunction(type, pointerWidth);
  }

  private changes(pair: Pair, seen: Readonly<ReadonlySet<string>>, numeric = true): boolean {
    if (JSON.stringify(pair.from) === JSON.stringify(pair.to)) { return false; }
    const key = pairKey(pair);
    if (seen.has(key)) { return false; }
    const next = new Set([...seen, key]);
    const from = expand(this.declarations, pair.from);
    if (from.kind === "union") { return from.items.some((item) => this.changes({ from: item, to: pair.to }, next, numeric)); }
    return this.changesShape({ from, to: expand(this.declarations, this.target(from, pair.to, next)) }, next, numeric);
  }

  private changesShape({ from, to }: Pair, seen: Readonly<ReadonlySet<string>>, numeric: boolean): boolean {
    if (from.kind === "tag") { return numeric && (to.kind === "int" || to.kind === "float"); }
    if (from.kind === "cell" && to.kind === "cell") { return this.changes({ from: unfold(from), to: unfold(to) }, seen, numeric); }
    if (from.kind === "keyed" && to.kind === "keyed") { return this.changesKeyed({ from, to }, seen, numeric); }
    if (from.kind === "fn" && to.kind === "fn") {
      return this.changes({ from: to.evidence, to: from.evidence }, seen)
        || from.parameters.some((type, index) => this.changes({ from: to.parameters[index], to: type }, seen))
        || this.changes({ from: from.result, to: to.result }, seen);
    }
    return from.kind === "record" && to.kind === "record" && from.items.some((item, index) => this.changes({ from: item, to: to.items[index] }, seen, numeric));
  }

  private changesKeyed({ from, to }: Pair<Of<"keyed">>, seen: Readonly<ReadonlySet<string>>, numeric: boolean): boolean {
    if (from.evidence === true && to.evidence === true) { return from.entries.length !== to.entries.length || evidenceIndices(from, to).some((index, slot) => index !== slot); }
    return to.entries.some(({ key, type }) => {
      const entry = from.entries.find((item) => item.key === key);
      return entry !== undefined && this.changes({ from: entry.type, to: type }, seen, numeric);
    });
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
    const compound = this.compound({ from, to });
    const number = from.kind === "tag" && (to.kind === "int" || to.kind === "float") ? numberLiteral(from.value, to.name, this.rendering.pointerWidth) : value;
    return compound ?? `return ${number};`;
  }

  private compound({ from, to }: Pair): string | undefined {
    // The cell it comes from may have other holders, so what both hold has one more.
    if (from.kind === "cell" && to.kind === "cell") { return `return ${this.rendering.kept(this.apply({ from: unfold(from), to: unfold(to) }, value), unfold(to))};`; }
    if (from.kind === "record" && to.kind === "record") {
      const tag = headTag(from);
      return `return ${this.layout.record(tag, from.items.map((item, index) => this.apply({ from: item, to: to.items[index] }, this.layout.item(value, tag, index))))};`;
    }
    if (from.kind === "keyed" && to.kind === "keyed") { return this.keyed(from, to); }
    if (from.kind === "fn" && to.kind === "fn") { return this.functionAdapter(from, to); }
    return undefined;
  }

  private keyed(from: Of<"keyed">, to: Of<"keyed">): string {
    if (from.evidence === true && to.evidence === true) { return `return [${evidenceIndices(from, to).map((index) => `${value}[${index}]`).join(", ")}];`; }
    const entries = to.entries.flatMap(({ key, type }) => {
      const entry = from.entries.find((item) => item.key === key);
      const convert = entry === undefined ? undefined : this.converter(entry.type, type);
      const name = JSON.stringify(key);
      return convert === undefined ? [] : [`[${name}]: ${convert}(${value}[${name}])`];
    });
    return `return { ...${value}, ${entries.join(", ")} };`;
  }

  private functionAdapter(from: Of<"fn">, to: Of<"fn">): string {
    const { annotate, types } = this.rendering;
    const evidence = this.converter(to.evidence, from.evidence);
    const parameters = [`$evidence${annotate(() => `: () => ${types.type(to.evidence)}`)}`, ...to.parameters.map((type, index) => `$operand${index}${annotate(() => `: ${types.type(type)}`)}`)];
    const operands = [evidence === undefined ? "$evidence" : `() => ${evidence}($evidence())`, ...to.parameters.map((type, index) => this.apply({ from: type, to: from.parameters[index] }, `$operand${index}`))].join(", ");
    const convert = this.converter(from.result, to.result);
    if (convert !== undefined && from.aborts) { return `return (${parameters.join(", ")}) => ${this.abortingResult(operands, convert)};`; }
    const result = convert === undefined ? `${value}(${operands})` : this.adaptResult({ from: from.result, to: to.result }, operands, convert);
    return `return (${parameters.join(", ")}) => ${result};`;
  }

  // An abort result is a tuple the converter must not see; it passes through unchanged.
  private abortingResult(operands: string, convert: string): string {
    this.adaptsAbort = true;
    const called = this.rendering.types.bouncing ? `$ltir_run(${value}(${operands}))` : `${value}(${operands})`;
    return `{ const $ltir_result = ${called}; return $ltir_aborted($ltir_result) ? $ltir_result : ${convert}($ltir_result); }`;
  }

  private adaptResult({ from, to }: Pair, operands: string, convert: string): string {
    if (!this.rendering.types.bouncing) { return `${convert}(${value}(${operands}))`; }
    return `$ltir_converting_bounce(${value}, [${operands}], ${this.tailArguments(from, to, convert)})`;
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
    const tag = sumTag(branch);
    if (tag === undefined) { return this.test(branch, operand); }
    const distinct = siblings.filter((item) => item !== branch).every((other) => {
      const shape = sumTag(other);
      return shape !== undefined && (shape !== tag || other.kind !== branch.kind);
    });
    if (!distinct) { return this.test(branch, operand); }
    return branch.kind === "record" ? this.layout.holds(operand, tag, branch.items.length) : this.layout.is(operand, tag);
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
      const tag = headTag(type);
      if (tag === undefined) { return [`Array.isArray(${operand})`, `${operand}.length === ${type.items.length}`, ...type.items.map((item, index) => this.test(item, `${operand}[${index}]`))].join(" && "); }
      return [this.layout.holds(operand, tag, type.items.length), ...type.items.slice(1).map((item, index) => this.test(item, this.layout.item(operand, tag, index + 1)))].join(" && ");
    }
    if (type.kind === "union") { return `(${type.items.map((item) => this.test(item, operand)).join(" || ")})`; }
    if (type.kind === "cell") { return this.test(unfold(type), operand); }
    return this.atom(type, operand);
  }

  private atom(type: Exclude<Type, { readonly kind: "record" | "union" | "cell" }>, operand: string): string {
    switch (type.kind) {
      case "tag": { return this.layout.is(operand, type.value); }
      case "int": case "float": { return `typeof ${operand} === "${numberFunction(type, this.rendering.pointerWidth).toLowerCase()}"`; }
      case "builtin": { return type.name === "String" ? `typeof ${operand} === "string"` : "true"; }
      case "never": { return "false"; }
      case "boundary": case "cap": case "fn": case "forall": case "hole": case "keyed": case "token": case "var": { return "true"; }
      case "named": { return JavaScriptLayout.isBytes(type) ? `${operand} instanceof Uint8Array` : `Array.isArray(${operand})`; }
      default: { return type satisfies never; }
    }
  }
}

export { JavaScriptCoercions };
