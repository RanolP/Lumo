import type { AssociatedType, Expression, MethodDeclaration } from "#src/lumo/syntax.ts";
import type { Cursor } from "#src/lumo/parse/cursor.ts";
import { TypeParser } from "#src/lumo/parse/type-parser.ts";

// The members of a cap or impl body, shared by declarations and by a with that writes its impl in place. A fn's body is
// Parsed by the expression callback, so this module needs no expression parser.
export const ImplParser = class {
  private readonly cursor: Cursor;
  private readonly types: InstanceType<typeof TypeParser>;
  private readonly expression: () => Expression;
  public constructor(cursor: Cursor, expression: () => Expression) { this.cursor = cursor; this.types = new TypeParser(cursor); this.expression = expression; }

  public method(): MethodDeclaration {
    const { loc } = this.cursor.expect("fn");
    const aborts = this.cursor.eat("!");
    const name = this.cursor.identifier().text;
    const signature = this.types.signature(loc, "declaration");
    this.cursor.expect("=");
    const body = this.expression();
    return { name, aborts, ...signature, body };
  }

  // A cap impl's body: its fns, `fn! op` where the operation may abort, and its associated types.
  public implBody(): { readonly methods: readonly MethodDeclaration[]; readonly associated: readonly AssociatedType[] } {
    const { items: methods, associated } = this.members(() => this.method());
    return { methods, associated };
  }

  // A named impl's `()`, whose value parameters are reserved.
  public emptyParameters(): void {
    this.cursor.expect("(");
    if (!this.cursor.at(")")) { this.cursor.fail("a named impl's value parameters are reserved; write ()"); }
    this.cursor.expect(")");
  }

  // A cap or impl body: `type Output;` or `type Output = T;` members end with `;`, fn members are separated by `,`.
  public members<Item>(item: () => Item): { readonly items: readonly Item[]; readonly associated: readonly AssociatedType[] } {
    this.cursor.expect("{");
    const items: Item[] = [];
    const associated: AssociatedType[] = [];
    let open = true;
    while (open && !this.cursor.eat("}")) {
      if (this.cursor.at("type")) { associated.push(this.associatedType()); }
      else { items.push(item()); open = this.cursor.eat(",") || (this.cursor.expect("}"), false); }
    }
    return { items, associated };
  }
  private associatedType(): AssociatedType {
    const { loc } = this.cursor.expect("type");
    const name = this.cursor.identifier().text;
    const type = this.cursor.eat("=") ? this.types.type() : undefined;
    this.cursor.expect(";");
    return { name, type, loc };
  }
};
