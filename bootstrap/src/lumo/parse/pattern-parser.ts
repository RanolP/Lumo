import type { NamedPatternField, Pattern, PatternFields } from "#src/lumo/syntax.ts";
import type { Cursor } from "#src/lumo/parse/cursor.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";

export const PatternParser = class {
  private readonly cursor: Cursor;
  public constructor(cursor: Cursor) { this.cursor = cursor; }

  public pattern(): Pattern {
    const loc = this.cursor.loc();
    if (this.cursor.eat("(")) { return this.parenthesized(loc); }
    if (this.cursor.eat("_")) { return { kind: "wildcardPattern", loc }; }
    return this.variantOrVariable(loc);
  }

  private parenthesized(loc: Loc): Pattern {
    if (this.cursor.eat(")")) { return { kind: "tuplePattern", fields: [], rest: undefined, loc }; }
    if (this.cursor.at("..")) { return { kind: "tuplePattern", fields: [], rest: this.rest(")"), loc }; }
    const first = this.pattern();
    if (this.cursor.eat(")")) { return first; }
    this.cursor.expect(",");
    const tail = this.cursor.eat(")") ? { fields: [], rest: undefined } : this.items(")", () => this.pattern());
    return { kind: "tuplePattern", fields: [first, ...tail.fields], rest: tail.rest, loc };
  }

  private variantOrVariable(loc: Loc): Pattern {
    const first = this.cursor.identifier();
    const path = [first.text];
    while (this.cursor.eat(".")) { path.push(this.cursor.identifier().text); }
    // `Point { x, .. }` and `Meters(m)` match a struct, as `Point.Point { x, .. }` does.
    if (path.length === 1 && (this.cursor.at("(") || this.cursor.at("{"))) { path.push(first.text); }
    if (path.length === 1) { return { kind: "variablePattern", name: first.text, loc }; }
    return { kind: "variantPattern", path, fields: this.fields(loc), loc };
  }

  private fields(loc: Loc): PatternFields {
    if (this.cursor.eat("(")) { return { kind: "positionalFields", loc, ...this.items(")", () => this.pattern()) }; }
    if (this.cursor.eat("{")) { return { kind: "namedFields", loc, ...this.items("}", () => this.namedField()) }; }
    return { kind: "unitFields", loc };
  }

  private namedField(): NamedPatternField {
    const token = this.cursor.identifier();
    const pattern: Pattern = this.cursor.eat(":") ? this.pattern() : { kind: "variablePattern", name: token.text, loc: token.loc };
    return { name: token.text, pattern, loc: token.loc };
  }

  private rest(end: string): Loc {
    const { loc } = this.cursor.expect("..");
    this.cursor.eat(",");
    this.cursor.expect(end);
    return loc;
  }

  private items<Item>(end: string, item: () => Item): { readonly fields: readonly Item[]; readonly rest: Loc | undefined } {
    const fields: Item[] = this.cursor.at(end) ? this.cursor.fail("a variant without fields is written without () or {}") : [];
    while (!this.cursor.eat(end)) {
      if (this.cursor.at("..")) { return { fields, rest: this.rest(end) }; }
      fields.push(item());
      if (!this.cursor.eat(",")) { this.cursor.expect(end); break; }
    }
    return { fields, rest: undefined };
  }
};
