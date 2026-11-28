import type { BundleTypeEntry, CapabilityInstance, EffectReference, Type, TypeParameter } from "#src/syntax.ts";
import type { Cursor } from "#src/parse/cursor.ts";
import { LtirSyntaxError } from "#src/parse/syntax-error.ts";
import type { Token } from "#src/parse/lexer.ts";

class TypeParser {
  private readonly cursor: Cursor;

  public constructor(cursor: Cursor) {
    this.cursor = cursor;
  }

  public type(): Type {
    switch (this.cursor.keyword()) {
      case "forall": { return this.forall();
      }
      case "mu": { return this.mu();
      }
      case "{": { return this.effectfulFunction();
      }
      default: { return this.union();
      }
    }
  }

  public typeParameters(): readonly TypeParameter[] {
    return this.cursor.at("[") ? this.cursor.delimited("[", "]", () => this.typeParameter("]")) : [];
  }

  public effects(): readonly EffectReference[] {
    if (!this.cursor.at("{")) {return [];}
    let sawRow = false;
    return this.cursor.delimited("{", "}", () => {
      const effect = this.effectReference();
      if (effect.kind === "row") {
        if (sawRow) {throw new LtirSyntaxError(effect.loc, "an effect set can contain at most one row variable");}
        sawRow = true;
      }
      return effect;
    });
  }

  // A cap name with its type arguments, `Raise[String]`; a cap without type parameters is written as its bare name.
  public capabilityInstance(): CapabilityInstance {
    const name = this.cursor.identifier();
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

  private typeParameter(end: string): TypeParameter {
    const name = this.cursor.identifier();
    const kindAnnotation = this.cursor.at(":") ? this.kindAnnotation(end) : undefined;
    return { name: name.text, kindAnnotation, loc: name.loc };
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
      const start = this.cursor.take(".");
      this.cursor.take(".");
      return { kind: "row", row: this.cursor.identifier().text, loc: start.loc };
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
    const effects = this.effects();
    const body = this.type();
    if (body.kind !== "function") {throw this.cursor.error("forall must quantify a function type");}
    return { kind: "forall", parameters, body: { ...body, effects }, loc: start.loc };
  }

  private mu(): Type {
    const start = this.cursor.take("mu");
    const name = this.cursor.identifier();
    this.cursor.take(".");
    return { kind: "mu", name: name.text, body: this.type(), loc: start.loc };
  }

  private effectfulFunction(): Type {
    const effects = this.effects();
    const body = this.term();
    if (body.kind !== "function") {throw this.cursor.error("an effect set must be followed by a function type");}
    return { ...body, effects };
  }

  private union(): Type {
    const items = this.cursor.separated("|", () => this.term());
    const [first] = items;
    return items.length === 1 ? first : { kind: "union", items, loc: first.loc };
  }

  private term(): Type {
    const token = this.cursor.current();
    switch (this.cursor.keyword()) {
      case "thunk": { return this.thunk(token);
      }
      case "return": { return this.returnType(token);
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
    const effects = this.effects();
    const computation = this.term();
    // A thunk has no effect set of its own: the set written before a function type is that function's.
    const moved = computation.kind === "function" && computation.effects.length === 0 && effects.length > 0;
    return { kind: "thunk", effects: moved ? [] : effects, computation: moved ? { ...computation, effects } : computation, captures: this.captures(), loc: token.loc };
  }

  private returnType(token: Token): Type {
    this.cursor.take();
    return { kind: "return", value: this.type(), loc: token.loc };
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

  // `(A, B)` is a tuple unless an arrow follows, which makes the items function parameters; a parameter may carry a `name:` label.
  private parenthesized(token: Token): Type {
    const items = this.cursor.delimited("(", ")", () => this.labelledType());
    if (!this.cursor.at("->")) {return { kind: "tuple", items, loc: token.loc };}
    this.cursor.take();
    return { kind: "function", effects: [], parameters: items, result: this.type(), loc: token.loc };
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
    const effectArgs = this.aliasEffectArguments();
    return { kind: "name", name: name.text, args, ...(effectArgs === undefined ? {} : { effectArgs }), loc: name.loc };
  }

  // The use-site notation for an alias's effect set argument, `Cb{Log, ..f}`, lives only here so it stays cheap to change.
  private aliasEffectArguments(): readonly EffectReference[] | undefined {
    return this.cursor.at("{") ? this.effects() : undefined;
  }
}

export { TypeParser };
