import type { AssociatedType, Attribute, Declaration, ImplDeclaration, MethodDeclaration, Type, TypeImplDeclaration, Variant, VariantFields } from "#src/lumo/syntax.ts";
import type { Cursor } from "#src/lumo/parse/cursor.ts";
import { ExpressionParser } from "#src/lumo/parse/expression-parser.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { StringLiteral } from "#src/lumo/lex/strings.ts";
import { TypeParser } from "#src/lumo/parse/type-parser.ts";
import { isIdentifier } from "#src/lumo/lex/lexer.ts";

export const DeclarationParser = class {
  private readonly cursor: Cursor;
  private readonly types: InstanceType<typeof TypeParser>;
  public constructor(cursor: Cursor) { this.cursor = cursor; this.types = new TypeParser(cursor); }

  public declaration(): Declaration {
    const attributes = this.attributes();
    if (attributes.length > 0) { return this.cursor.at("cap") ? this.cap(attributes) : this.cursor.fail("only a cap or its operations take attributes"); }
    const parsers: Readonly<Record<"type" | "fn" | "enum" | "struct" | "cap" | "impl" | "ext" | "import", () => Declaration>> = { type: () => this.alias(), fn: () => this.fn(), enum: () => this.enum(), struct: () => this.struct(), cap: () => this.cap([]), impl: () => this.impl(), ext: () => this.extension(), import: () => this.import() };
    const keyword = (["type", "fn", "enum", "struct", "cap", "impl", "ext", "import"] as const).find((candidate) => this.cursor.at(candidate));
    return keyword === undefined ? this.cursor.fail("expected a declaration") : parsers[keyword]();
  }

  private alias(): Declaration {
    const { loc } = this.cursor.expect("type");
    const name = this.cursor.identifier().text;
    const typeParameters = this.types.typeParameters();
    this.cursor.expect("=");
    return { kind: "aliasDeclaration", name, typeParameters, type: this.types.type(), loc };
  }

  private fn(): Declaration {
    return { kind: "functionDeclaration", ...this.method() };
  }
  private method(): MethodDeclaration {
    const { loc } = this.cursor.expect("fn");
    const name = this.cursor.identifier().text;
    const signature = this.types.signature(loc, "declaration");
    this.cursor.expect("=");
    const body = new ExpressionParser(this.cursor).expression();
    return { name, ...signature, body };
  }

  // `impl[T] Option[T]: PartialEq { fn eq(…) = …, … }`, or with a name, `impl[T] descending(T): Ord { … }`. A type is never
  // A name followed by `(`, so the two forms part at the second token.
  private impl(): Declaration {
    const { loc } = this.cursor.expect("impl");
    const typeParameters = this.types.typeParameters();
    const { name, self } = this.implSelf();
    if (name === undefined && !this.cursor.at(":")) { return this.typeImpl({ typeParameters, self, loc }, false); }
    this.cursor.expect(":");
    const capability = this.types.type();
    const { items: methods, associated } = this.members(() => this.method());
    return { kind: "implDeclaration", name, typeParameters, self, capability, associated, methods, loc };
  }
  // `ext impl[T] Option[T] { … }` attaches functions to a type another module declares.
  private extension(): Declaration {
    const { loc } = this.cursor.expect("ext");
    this.cursor.expect("impl");
    const typeParameters = this.types.typeParameters();
    const self = this.types.type();
    if (this.cursor.at(":")) { return this.cursor.fail("ext impl attaches functions to a type and names no cap"); }
    return this.typeImpl({ typeParameters, self, loc }, true);
  }
  // `impl[T] Option[T] { fn … , … }`: a type impl's fns, separated by `,`, and no associated types.
  private typeImpl(header: Pick<TypeImplDeclaration, "typeParameters" | "self" | "loc">, extension: boolean): Declaration {
    const { items: methods, associated } = this.members(() => this.method());
    if (associated.length > 0) { return this.cursor.fail("only a cap impl gives associated types"); }
    return { kind: "typeImplDeclaration", name: undefined, extension, ...header, methods };
  }
  private implSelf(): Pick<ImplDeclaration, "name" | "self"> {
    if (this.cursor.peek()?.kind !== "identifier" || this.cursor.peek(1)?.text !== "(") { return { name: undefined, self: this.types.type() }; }
    const name = this.cursor.identifier().text;
    this.cursor.expect("(");
    const self = this.types.type();
    this.cursor.expect(")");
    return { name, self };
  }

  private enum(): Declaration {
    const { loc } = this.cursor.expect("enum");
    const name = this.cursor.identifier().text;
    const typeParameters = this.types.typeParameters();
    this.cursor.expect("{");
    const variants = this.cursor.list<Variant>("}", () => {
      const start = this.cursor.expect(".").loc;
      const variant = this.cursor.identifier().text;
      return { name: variant, fields: this.variantFields(start), discriminant: this.discriminant(), loc: start };
    });
    return { kind: "enumDeclaration", name, typeParameters, variants, loc };
  }

  // `struct Point { x: i64 }`, `struct Meters(i64)` and `struct Unit` are enums with one variant named as the type.
  private struct(): Declaration {
    const { loc } = this.cursor.expect("struct");
    const name = this.cursor.identifier().text;
    const typeParameters = this.types.typeParameters();
    const fields = this.variantFields(this.cursor.loc());
    return { kind: "enumDeclaration", name, typeParameters, variants: [{ name, fields, discriminant: undefined, loc }], loc };
  }

  // `#[a.b] #[c]`: the attributes before a declaration or an operation.
  private attributes(): readonly Attribute[] {
    const attributes: Attribute[] = [];
    while (this.cursor.at("#[")) {
      const { loc } = this.cursor.expect("#[");
      const path = [this.cursor.identifier().text];
      while (this.cursor.eat(".")) { path.push(this.cursor.identifier().text); }
      this.cursor.expect("]");
      attributes.push({ path, loc });
    }
    return attributes;
  }

  // `cap Name[T]: Super + Other { fn op(params): Result, ... }`: each operation is a fn signature without a body.
  private cap(attributes: readonly Attribute[]): Declaration {
    const { loc } = this.cursor.expect("cap");
    const name = this.cursor.identifier().text;
    const typeParameters = this.types.typeParameters();
    const supers: Type[] = [];
    if (this.cursor.eat(":")) { do { supers.push(this.types.type()); } while (this.cursor.eat("+")); }
    const { items: operations, associated } = this.members(() => {
      const marks = this.attributes();
      const start = this.cursor.expect("fn").loc;
      const operation = this.cursor.identifier().text;
      return { name: operation, attributes: marks, ...this.types.signature(start, "declaration") };
    });
    return { kind: "capDeclaration", name, attributes, typeParameters, supers, associated, operations, loc };
  }

  // A cap or impl body: `type Output;` or `type Output = T;` members end with `;`, fn members are separated by `,`.
  private members<Item>(item: () => Item): { readonly items: readonly Item[]; readonly associated: readonly AssociatedType[] } {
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

  private import(): Declaration {
    const { loc } = this.cursor.expect("import");
    const next = this.cursor.peek();
    if (next?.kind === "string") {return this.stringImport(next, loc);}
    const path = [this.cursor.identifier().text];
    while (this.cursor.eat(".")) { path.push(this.cursor.identifier().text); }
    if (this.cursor.at("as")) {return this.cursor.fail("an identifier import path cannot have an alias");}
    return { kind: "importDeclaration", path, alias: undefined, loc };
  }

  private stringImport(token: StringLiteral, loc: Loc): Declaration {
    this.cursor.take();
    const pathText = token.parts.map((part) => {
      if (part.kind === "interpolation") {throw new LumoSyntaxError(part.loc, "interpolation is not allowed in an import path");}
      if (part.value === undefined) {throw new LumoSyntaxError(part.loc, "escaped text is not allowed in an import path");}
      return part.value;
    }).join("");
    const path = pathText.split(".");
    if (path.some((segment) => segment === "")) {return this.cursor.fail("import path segments cannot be empty");}
    const aliasRequired = !isIdentifier(path.at(-1) ?? "");
    const alias = this.cursor.eat("as") ? this.cursor.identifier().text : undefined;
    if (aliasRequired && alias === undefined) {return this.cursor.fail("an import path ending in a non-identifier requires 'as'");}
    return { kind: "importDeclaration", path, alias, loc };
  }

  // `= -1` after a variant; only `-` and an unsuffixed integer, since Lumo has no subtraction to fold.
  private discriminant(): Variant["discriminant"] {
    if (!this.cursor.eat("=")) { return undefined; }
    const loc = this.cursor.loc();
    const negative = this.cursor.eat("-");
    const token = this.cursor.peek();
    if (token?.kind !== "integer" || token.suffix !== "") { return this.cursor.fail("expected an integer without a suffix"); }
    this.cursor.take();
    const magnitude = BigInt(token.text.replaceAll("_", ""));
    return { value: negative ? -magnitude : magnitude, loc };
  }

  private variantFields(loc: Loc): VariantFields {
    if (this.cursor.eat("(")) {
      if (this.cursor.at(")")) { return this.cursor.fail("a variant without fields is written without () or {}"); }
      return { kind: "positionalFields", loc, fields: this.cursor.list(")", () => {
        const start = this.cursor.loc();
        const priv = this.cursor.eat("priv");
        return { priv, type: this.types.type(), loc: start };
      }) };
    }
    if (this.cursor.eat("{")) {
      if (this.cursor.at("}")) { return this.cursor.fail("a variant without fields is written without () or {}"); }
      return { kind: "namedFields", loc, fields: this.cursor.list("}", () => {
        const priv = this.cursor.eat("priv");
        const name = this.cursor.identifier();
        this.cursor.expect(":");
        return { priv, name: name.text, type: this.types.type(), loc: name.loc };
      }) };
    }
    return { kind: "unitFields", loc };
  }
};
