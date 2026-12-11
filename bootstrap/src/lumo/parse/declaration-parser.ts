import type { Attribute, Declaration, ImplDeclaration, MethodDeclaration, Type, TypeImplDeclaration, Variant, VariantFields } from "#src/lumo/syntax.ts";
import type { Cursor } from "#src/lumo/parse/cursor.ts";
import { ExpressionParser } from "#src/lumo/parse/expression-parser.ts";
import { ImplParser } from "#src/lumo/parse/impl-parser.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { StringLiteral } from "#src/lumo/lex/strings.ts";
import { TypeParser } from "#src/lumo/parse/type-parser.ts";
import { isIdentifier } from "#src/lumo/lex/lexer.ts";

export const DeclarationParser = class {
  private readonly cursor: Cursor;
  private readonly types: InstanceType<typeof TypeParser>;
  private readonly impls: InstanceType<typeof ImplParser>;
  public constructor(cursor: Cursor) {
    this.cursor = cursor;
    this.types = new TypeParser(cursor);
    this.impls = new ImplParser(cursor, () => new ExpressionParser(cursor).expression());
  }

  public declaration(): Declaration {
    const attributes = this.attributes();
    if (attributes.length > 0 && this.cursor.at("fn")) { return { ...this.function(), attributes }; }
    if (attributes.length > 0) { return this.cursor.at("cap") ? this.cap(attributes) : this.cursor.fail("only a cap, its operations or a fn take attributes"); }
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
    return this.function();
  }
  private function(): Extract<Declaration, { readonly kind: "functionDeclaration" }> {
    const { aborts, ...method } = this.method();
    if (aborts) { throw new LumoSyntaxError(method.loc, "only a cap's operations and the impl fns that implement them are written fn!"); }
    return { kind: "functionDeclaration", ...method };
  }
  private method(): MethodDeclaration {
    return this.impls.method();
  }

  // `impl[T] Option[T]: PartialEq { fn eq(…) = …, … }`, or with a name, `impl descending[T: Ord]() = T: Ord { … }`. A named
  // Impl's name and type parameters are followed by `(`, which never follows a type.
  private impl(): Declaration {
    const { loc } = this.cursor.expect("impl");
    if (this.namedImplAhead()) { return this.namedImpl(loc); }
    const { typeParameters, effects } = this.implParameters();
    const self = this.types.type();
    if (this.cursor.eat(":")) { return this.capImpl({ typeParameters, effects, self, loc }); }
    if (effects.length > 0) { return this.cursor.fail("a type impl's fns write their own effects; only a cap impl requires caps"); }
    return this.typeImpl({ typeParameters, self, loc }, false);
  }
  // `impl[T] Option[T]: PartialEq { … }`, after its `:`.
  private capImpl(header: Pick<ImplDeclaration, "typeParameters" | "effects" | "self" | "loc">): Declaration {
    const capability = this.types.type();
    if (this.cursor.at("abort")) { return this.cursor.fail("only a named impl may abort; an unnamed impl's with is not written in the code"); }
    const { methods, associated } = this.impls.implBody();
    return { kind: "implDeclaration", name: undefined, ...header, capability, abort: undefined, associated, methods };
  }
  // `impl none_on_oom[T]() = AllocError abort Option[T] { … }`: after `=`, `Self: Cap`, or the cap alone when it has no Self.
  private namedImpl(loc: Loc): Declaration {
    const name = this.cursor.identifier().text;
    const { typeParameters, effects } = this.implParameters();
    this.impls.emptyParameters();
    this.cursor.expect("=");
    const written = this.types.type();
    const self = this.cursor.eat(":") ? written : undefined;
    const capability = self === undefined ? written : this.types.type();
    const abort = this.cursor.eat("abort") ? this.types.type() : undefined;
    const { methods, associated } = this.impls.implBody();
    return { kind: "implDeclaration", name, typeParameters, effects, self, capability, abort, associated, methods, loc };
  }
  // `[T: PartialEq]{fs.Fs}`: an impl's type parameters, then its effects, in a fn's order.
  private implParameters(): Pick<ImplDeclaration, "typeParameters" | "effects"> {
    const typeParameters = this.types.typeParameters();
    return { typeParameters, effects: this.types.effects() };
  }
  // An identifier, then type parameters in balanced `[…]` and effects in balanced `{…}`, then `(`.
  private namedImplAhead(): boolean {
    if (this.cursor.peek()?.kind !== "identifier") { return false; }
    const parameters = this.punctuation(1) === "[" ? this.pastBrackets(1, "[", "]") : 1;
    const effects = parameters !== undefined && this.punctuation(parameters) === "{" ? this.pastBrackets(parameters, "{", "}") : parameters;
    return effects !== undefined && this.punctuation(effects) === "(";
  }
  // The offset just past the balanced brackets that open at `start`, or undefined when the input ends first.
  private pastBrackets(start: number, open: string, close: string): number | undefined {
    for (let ahead = start, depth = 0; this.cursor.peek(ahead) !== undefined; ahead += 1) {
      const text = this.punctuation(ahead);
      if (text === open) { depth += 1; } else if (text === close) { depth -= 1; if (depth === 0) { return ahead + 1; } }
    }
    return undefined;
  }
  private punctuation(ahead: number): string | undefined {
    const token = this.cursor.peek(ahead);
    return token?.kind === "punctuation" ? token.text : undefined;
  }
  // `ext impl[T] Option[T] { … }` attaches functions to a type another module declares.
  private extension(): Declaration {
    const { loc } = this.cursor.expect("ext");
    this.cursor.expect("impl");
    const typeParameters = this.types.typeParameters();
    if (this.cursor.at("{")) { return this.cursor.fail("a type impl's fns write their own effects; only a cap impl requires caps"); }
    const self = this.types.type();
    if (this.cursor.at(":")) { return this.cursor.fail("ext impl attaches functions to a type and names no cap"); }
    return this.typeImpl({ typeParameters, self, loc }, true);
  }
  // `impl[T] Option[T] { fn …; … }`: a type impl's fns, each ending with `;`, and no associated types.
  private typeImpl(header: Pick<TypeImplDeclaration, "typeParameters" | "self" | "loc">, extension: boolean): Declaration {
    const { items, associated } = this.impls.members((): MethodDeclaration | ImplDeclaration => this.cursor.at("impl") ? this.heldImpl(header, extension) : this.method());
    if (associated.length > 0) { return this.cursor.fail("only a cap impl gives associated types"); }
    const methods = items.filter((item): item is MethodDeclaration => !("kind" in item));
    const marked = methods.find((method) => method.aborts);
    if (marked !== undefined) { throw new LumoSyntaxError(marked.loc, "only a cap's operations and the impl fns that implement them are written fn!"); }
    return { kind: "typeImplDeclaration", name: undefined, extension, ...header, methods, impls: items.filter((item): item is ImplDeclaration => "kind" in item) };
  }
  // `impl capture[E]() = Raise[E] abort Option[T] { … }` in `impl[T] Option[T] { … }`: a named impl the type holds, which
  // Takes the type impl's type parameters before its own. An unnamed impl has no name to hold it by.
  private heldImpl(header: Pick<TypeImplDeclaration, "typeParameters" | "self">, extension: boolean): ImplDeclaration {
    const { loc } = this.cursor.expect("impl");
    if (extension) { return this.cursor.fail("an ext impl holds no impls"); }
    if (!this.namedImplAhead()) { return this.cursor.fail("a type impl holds only named impls, such as impl capture() = …"); }
    const held = this.namedImpl(loc);
    if (held.kind !== "implDeclaration") { return this.cursor.fail("internal error: a named impl is not an impl"); }
    return { ...held, typeParameters: [...header.typeParameters, ...held.typeParameters], owner: header.self };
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
    const { items: operations, associated } = this.impls.members(() => {
      const marks = this.attributes();
      const start = this.cursor.expect("fn").loc;
      const aborts = this.cursor.eat("!");
      const operation = this.cursor.identifier().text;
      return { name: operation, attributes: marks, aborts, ...this.types.signature(start, "declaration") };
    });
    return { kind: "capDeclaration", name, attributes, typeParameters, supers, associated, operations, loc };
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
