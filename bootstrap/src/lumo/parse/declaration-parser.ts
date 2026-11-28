import type { Declaration, Variant, VariantFields } from "#src/lumo/syntax.ts";
import type { Cursor } from "#src/lumo/parse/cursor.ts";
import { ExpressionParser } from "#src/lumo/parse/expression-parser.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { TypeParser } from "#src/lumo/parse/type-parser.ts";

export const DeclarationParser = class {
  private readonly cursor: Cursor;
  private readonly types: InstanceType<typeof TypeParser>;
  public constructor(cursor: Cursor) { this.cursor = cursor; this.types = new TypeParser(cursor); }

  public declaration(): Declaration {
    if (this.cursor.at("fn")) { return this.fn(); }
    if (this.cursor.at("enum")) { return this.enum(); }
    if (this.cursor.at("import")) { return this.import(); }
    return this.cursor.fail("expected a declaration");
  }

  private fn(): Declaration {
    const { loc } = this.cursor.expect("fn");
    const name = this.cursor.identifier().text;
    const signature = this.types.signature(loc, "declaration");
    this.cursor.expect("=");
    const body = new ExpressionParser(this.cursor).expression();
    return { kind: "functionDeclaration", name, ...signature, body };
  }

  private enum(): Declaration {
    const { loc } = this.cursor.expect("enum");
    const name = this.cursor.identifier().text;
    const typeParameters = this.types.typeParameters();
    this.cursor.expect("{");
    const variants = this.cursor.list<Variant>("}", () => {
      const start = this.cursor.expect(".").loc;
      const variant = this.cursor.identifier().text;
      return { name: variant, fields: this.variantFields(start), loc: start };
    });
    return { kind: "enumDeclaration", name, typeParameters, variants, loc };
  }

  private import(): Declaration {
    const { loc } = this.cursor.expect("import");
    const path = [this.cursor.identifier().text];
    while (this.cursor.eat(".")) { path.push(this.cursor.identifier().text); }
    return { kind: "importDeclaration", path, loc };
  }

  private variantFields(loc: Loc): VariantFields {
    if (this.cursor.eat("(")) { return { kind: "positionalFields", loc, fields: this.cursor.list(")", () => this.types.type()) }; }
    if (this.cursor.eat("{")) {
      return { kind: "namedFields", loc, fields: this.cursor.list("}", () => {
        const name = this.cursor.identifier();
        this.cursor.expect(":");
        return { name: name.text, type: this.types.type(), loc: name.loc };
      }) };
    }
    return { kind: "unitFields", loc };
  }
};
