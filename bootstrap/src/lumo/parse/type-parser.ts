import type { Parameter, Signature, Type, TypeParameter } from "#src/lumo/syntax.ts";
import type { Cursor } from "#src/lumo/parse/cursor.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";

export const TypeParser = class {
  private readonly cursor: Cursor;
  public constructor(cursor: Cursor) { this.cursor = cursor; }

  public typeParameters(): readonly TypeParameter[] {
    return this.cursor.eat("[") ? this.cursor.list("]", () => {
      const token = this.cursor.identifier();
      const bounds: Type[] = [];
      if (this.cursor.eat(":")) { do { bounds.push(this.type()); } while (this.cursor.eat("+")); }
      return { name: token.text, bounds, loc: token.loc };
    }) : [];
  }

  // `{Clock, util.Log}`: the caps a fn or an impl requires, after its type parameters.
  public effects(): readonly Type[] { return this.cursor.eat("{") ? this.cursor.list("}", () => this.type()) : []; }

  public signature(loc: Loc, mode: "type" | "declaration"): Signature {
    const typeParameters = this.typeParameters();
    const effects = this.effects();
    this.cursor.expect("(");
    const parameters = this.cursor.list(")", () => this.parameter(mode));
    const result: Type = this.cursor.eat(mode === "type" ? "->" : ":") ? this.type() : { kind: "unitType", loc };
    return { typeParameters, effects, parameters, result, loc };
  }

  private parameter(mode: "type" | "declaration"): Parameter {
    const loc = this.cursor.loc();
    if (mode === "declaration" || (this.cursor.peek()?.kind === "identifier" && this.cursor.peek(1)?.text === ":")) {
      const marked = mode === "declaration" ? (["mut", "let"] as const).find((candidate) => this.cursor.eat(candidate)) : undefined;
      const name = this.cursor.identifier().text;
      this.cursor.expect(":");
      return { name, type: this.type(), mode: marked ?? "value", loc };
    }
    return { name: undefined, type: this.type(), mode: "value", loc };
  }

  public type(): Type {
    const loc = this.cursor.loc();
    if (this.cursor.eat("!")) { return { kind: "neverType", loc }; }
    if (this.cursor.eat("box")) { return { kind: "boxType", type: this.type(), loc }; }
    if (this.cursor.eat("fn")) { return { kind: "functionType", ...this.signature(loc, "type") }; }
    if (this.cursor.eat("[")) { return this.array(loc); }
    return this.atom(loc);
  }

  private atom(loc: Loc): Type {
    if (this.cursor.eat("(")) { return this.parenthesized(loc); }
    const name = this.cursor.identifier().text;
    const args = this.cursor.eat("[") ? this.cursor.list("]", () => this.type()) : [];
    let type: Type = { kind: "nameType", name, arguments: args, loc };
    while (this.cursor.eat(".")) {
      const member = this.cursor.identifier().text;
      type = { kind: "projectionType", base: type, member, arguments: this.cursor.eat("[") ? this.cursor.list("]", () => this.type()) : [], loc };
    }
    return type;
  }

  private parenthesized(loc: Loc): Type {
    if (this.cursor.eat(")")) { return { kind: "unitType", loc }; }
    const first = this.type();
    if (this.cursor.eat(",")) { return { kind: "tupleType", elements: [first, ...this.cursor.list(")", () => this.type())], loc }; }
    this.cursor.expect(")");
    return first;
  }

  private array(loc: Loc): Type {
    const element = this.type();
    const length = this.cursor.eat(";") ? this.cursor.peek() : undefined;
    if (length !== undefined && length.kind !== "integer") { return this.cursor.fail("expected an integer array length"); }
    if (length !== undefined) { this.cursor.take(); }
    this.cursor.expect("]");
    return { kind: "arrayType", element, length, loc };
  }
};
