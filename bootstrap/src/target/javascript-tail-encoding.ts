import type { Annotation, JavaScriptTypes, PointerWidth } from "#src/target/javascript-types.ts";
import { expand, unfold } from "#src/lipir/types.ts";
import type { Declared } from "#src/lipir/types.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { alternatives } from "#src/lipir/subtype.ts";
import { sumTag } from "#src/target/sum-types.ts";
import { targetInteger } from "#src/types/integers.ts";

interface Rendering { readonly annotate: Annotation; readonly types: Readonly<JavaScriptTypes>; readonly pointerWidth: PointerWidth }

const value = "$ltir_raw";

const matches = (type: Type): string => {
  const tag = JSON.stringify(sumTag(type));
  return type.kind === "record" ? `Array.isArray(${value}) && ${value}[0] === ${tag}` : `${value} === ${tag}`;
};

// Closed results can encode from the final raw value, regardless of the conversions on deeper tail edges.
class JavaScriptTailEncoding {
  private readonly encoders = new Map<string, { readonly name: string; readonly text: string }>();
  private readonly declarations: Declared;
  private readonly rendering: Rendering;

  public constructor(declarations: Readonly<Declared>, rendering: Readonly<Rendering>) {
    this.declarations = declarations;
    this.rendering = rendering;
  }

  public definitions(): readonly string[] {
    return [...this.encoders.values()].map(({ text }) => text);
  }

  public encoder(type: Type): string {
    const key = JSON.stringify(type);
    const known = this.encoders.get(key);
    if (known !== undefined) {return known.name;}
    const name = `$ltir_encode_${this.encoders.size}`;
    this.encoders.set(key, { name, text: "" });
    this.encoders.set(key, { name, text: this.definition(type, name) });
    return name;
  }

  private definition(type: Type, name: string): string {
    const { annotate, types } = this.rendering;
    const input = annotate(() => `: $ltir_Raw<${types.type(type)}>`);
    const output = annotate(() => `: ${types.type(type)}`);
    return `function ${name}(${value}${input})${output} { ${this.body(expand(this.declarations, type))} }`;
  }

  private body(type: Type): string {
    switch (type.kind) {
      case "int": {return `return ${targetInteger(type.name, this.rendering.pointerWidth).endsWith("64") ? "BigInt" : "Number"}(${value});`;}
      case "tag": {return `return ${JSON.stringify(type.value)};`;}
      case "record": {return `return [${type.items.map((item, index) => `${this.encoder(item)}(${value}[${index}])`).join(", ")}];`;}
      case "cell": {return `return ${this.encoder(unfold(type))}(${value});`;}
      case "union": {return this.union(type);}
      case "named": case "var": {throw new Error(`internal error: a closed encoding contains ${type.name}`);}
      case "builtin": {return `return ${type.name === "String" ? `String(${value})` : value};`;}
      case "boundary": case "cap": case "fn": case "forall": case "hole": case "keyed": case "never": case "token": {return `return ${value};`;}
      default: {return type satisfies never;}
    }
  }

  private union(type: Type): string {
    const { annotate, types } = this.rendering;
    const input = annotate(() => `: $ltir_Raw<${types.type(type)}>`);
    const branches = alternatives(this.declarations, type).map((item) => {
      const predicate = annotate(() => `: ${value} is $ltir_Raw<${types.type(item)}>`);
      return `if (((${value}${input})${predicate} => ${matches(item)})(${value})) { return ${this.encoder(item)}(${value}); }`;
    });
    return `${branches.join(" ")} throw new Error("internal error: invalid raw tail result");`;
  }
}

export { JavaScriptTailEncoding };
