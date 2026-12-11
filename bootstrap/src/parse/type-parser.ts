import type { BundleTypeEntry, CapabilityInstance, EffectReference, OperationEntry, Type, TypeParameter } from "#src/syntax.ts";
import type { Cursor } from "#src/parse/cursor.ts";
import { LtirSyntaxError } from "#src/parse/syntax-error.ts";
import type { Token } from "#src/parse/lexer.ts";

const abortName = "Abort";

// `fn` and `thunk` take their abort mark `!` right after the keyword, since a spaced `!` is the never type.
const marked = (keyword: Token, mark: Token): boolean => mark.loc.line === keyword.loc.line && mark.loc.column === keyword.loc.column + keyword.text.length;

class TypeParser {
  private readonly cursor: Cursor;
  public constructor(cursor: Cursor) {
    this.cursor = cursor;
  }

  public type(allowCaptures = true): Type {
    const type = this.baseType(allowCaptures);
    if (allowCaptures && this.cursor.at("at") && (type.kind === "name" || type.kind === "tag" || type.kind === "tuple" || type.kind === "union" || type.kind === "mu")) {
      return { ...type, captures: this.captures() };
    }
    return type;
  }

  private baseType(allowCaptures: boolean): Type {
    if (this.cursor.at("forall")) {return this.forall();}
    if (this.cursor.at("mu")) {return this.mu();}
    return this.union(allowCaptures);
  }

  public typeParameters(): readonly TypeParameter[] {
    return this.cursor.at("[") ? this.cursor.delimited("[", "]", () => this.typeParameter("]")) : [];
  }

  public effects(): readonly EffectReference[] {
    if (!this.cursor.at("{")) {return [];}
    return this.cursor.delimited("{", "}", () => this.effectReference());
  }

  // A cap name with its type arguments, `Raise[String]`; a cap without type parameters is written as its bare name.
  public capabilityInstance(): CapabilityInstance {
    const name = this.cursor.identifier();
    if (name.text === abortName) {throw new LtirSyntaxError(name.loc, "Abort is a builtin capability; mark an operation that may abort with fn! instead of listing Abort");}
    if (!this.cursor.at("[")) {return { capability: name.text, loc: name.loc };}
    return { capability: name.text, args: this.cursor.delimited("[", "]", () => this.type()), loc: name.loc };
  }

  public bundleTypeEntries(): readonly BundleTypeEntry[] {
    return this.cursor.delimited("{", "}", () => {
      const tag = this.cursor.tag();
      this.cursor.take(":");
      return { tag: tag.text, type: this.type(), loc: tag.loc };
    });
  }

  // A cap's operations.
  public operationEntries(): readonly OperationEntry[] {
    return this.cursor.delimited("{", "}", () => {
      const tag = this.cursor.tag();
      this.cursor.take(":");
      const type = this.type();
      return { tag: tag.text, type, loc: tag.loc };
    });
  }

  private typeParameter(end: string): TypeParameter {
    const name = this.cursor.identifier();
    const source = this.cursor.current().kind === "tag" ? this.cursor.tag().text : undefined;
    const kindAnnotation = this.cursor.at(":") ? this.kindAnnotation(end) : undefined;
    return { name: name.text, kindAnnotation, ...source === undefined ? {} : { source }, loc: name.loc };
  }

  // A kind annotation is kept as the text of its tokens, up to the next parameter or the end of the list.
  private kindAnnotation(end: string): string {
    this.cursor.take(":");
    const parts: string[] = [];
    while (!this.cursor.at(",") && !this.cursor.at(end)) {parts.push(this.cursor.take().text);}
    return parts.join(" ");
  }

  private effectReference(): EffectReference {
    if (this.cursor.at(".")) {
      throw new LtirSyntaxError(this.cursor.take(".").loc, "an effect set holds only caps and named capabilities; there are no effect row variables");
    }
    if (this.cursor.lookahead(1).kind !== "symbol" || this.cursor.lookahead(1).text !== ":") {return { kind: "capability", ...this.capabilityInstance() };}
    const name = this.cursor.identifier();
    this.cursor.take(":");
    return { kind: "capability", name: name.text, ...this.capabilityInstance(), loc: name.loc };
  }

  private captures(): readonly string[] {
    if (!this.cursor.at("at")) {return [];}
    this.cursor.take("at");
    return this.cursor.delimited("{", "}", () => this.cursor.identifier().text);
  }

  private forall(): Type {
    const start = this.cursor.take("forall");
    const parameters = this.cursor.separated(",", () => this.typeParameter("."));
    this.cursor.take(".");
    const body = this.type();
    if (body.kind !== "function") {throw this.cursor.error("forall must quantify a function type");}
    return { kind: "forall", parameters, body, loc: start.loc };
  }

  private mu(): Type {
    const start = this.cursor.take("mu");
    const name = this.cursor.identifier();
    this.cursor.take(".");
    return { kind: "mu", name: name.text, body: this.type(false), loc: start.loc };
  }

  // `fn {E} (A) -> R`, or `fn! {E} (A) -> R` when the function may abort.
  private functionType(token: Token, allowCaptures: boolean): Type {
    this.cursor.take();
    const aborts = this.abortMark(token);
    const effects = this.effects();
    const parameters = this.cursor.delimited("(", ")", () => this.labelledType());
    this.cursor.take("->");
    return { kind: "function", aborts, effects, parameters, result: this.type(allowCaptures), loc: token.loc };
  }

  private abortMark(keyword: Token): boolean {
    if (!this.cursor.at("!") || !marked(keyword, this.cursor.current())) {return false;}
    this.cursor.take("!");
    return true;
  }

  private union(allowCaptures: boolean): Type {
    const items = this.cursor.separated("|", () => this.term(allowCaptures));
    const [first] = items;
    return items.length === 1 ? first : { kind: "union", items, loc: first.loc };
  }

  private term(allowCaptures = true): Type {
    const token = this.cursor.current();
    switch (this.cursor.keyword()) {
      case "fn": { return this.functionType(token, allowCaptures);
      }
      case "thunk": { return this.thunk(token);
      }
      case "return": { return this.returnType(token, allowCaptures);
      }
      case "bundle": { return this.bundle(token);
      }
      case "handler": { return this.handler(token);
      }
      default: { return this.atom(token);
      }
    }
  }

  private thunk(token: Token): Type {
    this.cursor.take();
    const aborts = this.abortMark(token);
    const effects = this.effects();
    const computation = this.term(false);
    if (aborts && computation.kind !== "return") {throw new LtirSyntaxError(token.loc, "thunk! is written only before 'return T'; a thunk holding a function is written 'thunk fn! ...'");}
    // A thunk has no effect set of its own: the set written before a function type is that function's.
    const moved = computation.kind === "function" && computation.effects.length === 0 && effects.length > 0;
    return { kind: "thunk", aborts, effects: moved ? [] : effects, computation: moved ? { ...computation, effects } : computation, captures: this.captures(), loc: token.loc };
  }

  private returnType(token: Token, allowCaptures: boolean): Type {
    this.cursor.take();
    return { kind: "return", value: this.type(allowCaptures), loc: token.loc };
  }

  private bundle(token: Token): Type {
    this.cursor.take();
    return { kind: "bundle", entries: this.bundleTypeEntries(), loc: token.loc };
  }

  private handler(token: Token): Type {
    this.cursor.take();
    this.cursor.take("[");
    const result = this.type();
    this.cursor.take("]");
    const effects = this.effects();
    this.cursor.take("for");
    const capabilities = this.cursor.separated(",", () => this.capabilityInstance());
    return { kind: "handler", result, effects, capabilities, captures: this.captures(), loc: token.loc };
  }

  private atom(token: Token): Type {
    if (token.kind === "tag") {
      this.cursor.take();
      return { kind: "tag", value: token.text, loc: token.loc };
    }
    if (this.cursor.at("!")) {return { kind: "name", name: this.cursor.take("!").text, args: [], loc: token.loc };}
    return this.cursor.at("(") ? this.parenthesized(token) : this.named();
  }

  // `(A, B)` is a tuple; a function type is written with a leading `fn`.
  private parenthesized(token: Token): Type {
    const items = this.cursor.delimited("(", ")", () => this.type());
    if (this.cursor.at("->")) {throw this.cursor.error("a function type is written 'fn (A) -> R'");}
    return { kind: "tuple", items, loc: token.loc };
  }

  private labelledType(): Type {
    if (this.cursor.current().kind === "identifier" && this.cursor.lookahead(1).kind === "symbol" && this.cursor.lookahead(1).text === ":") {
      this.cursor.take();
      this.cursor.take(":");
    }
    return this.type();
  }

  private named(): Type {
    const name = this.cursor.identifier();
    const args = this.cursor.at("[") ? this.cursor.delimited("[", "]", () => this.type()) : [];
    return { kind: "name", name: name.text, args, loc: name.loc };
  }
}

export { TypeParser };
