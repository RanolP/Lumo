import type { BundleEntry, CapabilityArgument, Comput, FunctionDeclaration, HandlerCapability, Loc, MatchCase, Parameter, Type, Value, WithCapability, WithEntry } from "#src/syntax.ts";
import { asComput, asValue, callee } from "#src/parse/slots.ts";
import type { Cursor } from "#src/parse/cursor.ts";
import type { Token } from "#src/parse/lexer.ts";
import { TypeParser } from "#src/parse/type-parser.ts";
import { describeCapability } from "#src/types/describe.ts";
import { isValue } from "#src/syntax.ts";
import { parsePattern } from "#src/parse/pattern.ts";

// What a function declaration and a function expression share after their `fn` head.
type FunctionDefinition = Pick<FunctionDeclaration, "typeParameters" | "effects" | "parameters" | "result" | "body">;

// A postfix chain in progress: `start` locates the chain's head for slot errors, and pending type arguments wait for the call they apply to.
interface PostfixChain {
  readonly start: Loc;
  readonly expression: Value | Comput;
  readonly typeArguments: readonly Type[];
}

type ValueOperator = "roll" | "unroll" | "force" | "return" | "dup" | "drop";
const valueOperators: Readonly<ReadonlySet<string>> = new Set<ValueOperator>(["roll", "unroll", "force", "return", "dup", "drop"]);
const isValueOperator = (text: string): text is ValueOperator => valueOperators.has(text);

class ExpressionParser {
  private readonly cursor: Cursor;
  private readonly types: TypeParser;

  public constructor(cursor: Cursor) {
    this.cursor = cursor;
    this.types = new TypeParser(cursor);
  }

  public comput(slot: string): Comput {
    const { loc } = this.cursor.current();
    return asComput(this.expression(), slot, loc);
  }

  public functionDefinition(): FunctionDefinition {
    const typeParameters = this.types.typeParameters();
    const effects = this.types.effects();
    const parameters = this.parameters();
    this.cursor.take(":");
    const result = this.types.type();
    this.cursor.take(":=");
    return { typeParameters, effects, parameters, result, body: this.comput("the function body") };
  }

  private value(slot: string): Value {
    const { loc } = this.cursor.current();
    return asValue(this.expression(), slot, loc);
  }

  private parameters(): readonly Parameter[] {
    return this.cursor.delimited("(", ")", () => {
      const name = this.cursor.valueIdentifier();
      this.cursor.take(":");
      return { name: name.text, type: this.types.type(), loc: name.loc };
    });
  }

  private arguments(slot: string): readonly Value[] {
    return this.cursor.delimited("(", ")", () => this.value(slot));
  }

  private expression(): Value | Comput {
    const expression = this.control();
    if (!this.cursor.at(":")) {return expression;}
    const start = this.cursor.take(":");
    const type = this.types.type();
    return isValue(expression) ? { kind: "assertValue", value: expression, type, loc: start.loc } : { kind: "assertComput", value: expression, type, loc: start.loc };
  }

  private control(): Value | Comput {
    switch (this.cursor.keyword()) {
      case "let": { return this.letExpression();
      }
      case "with": { return this.with();
      }
      case "jump": { return this.jump();
      }
      case "abort": { return this.abort();
      }
      default: { return this.postfix();
      }
    }
  }

  private letExpression(): Comput {
    const start = this.cursor.take("let");
    const name = this.cursor.valueIdentifier();
    this.cursor.take("=");
    const value = this.comput("the let value");
    this.cursor.take("in");
    return { kind: "let", name: name.text, value, body: this.comput("the let body"), loc: start.loc };
  }

  // `with { {a: A, b: B} = H, j = join (x: T) := e } in body`: one scope holding every binding.
  private with(): Comput {
    this.cursor.take("with");
    const entries = this.cursor.delimited("{", "}", () => this.withEntry());
    if (entries.length === 0) {throw this.cursor.error("a with block needs at least one binding");}
    this.cursor.take("in");
    return { kind: "with", entries, body: this.comput("the with body"), loc: entries[0].loc };
  }

  private withEntry(): WithEntry {
    if (this.cursor.at("{")) {
      const bindings = this.withBindings();
      const handler = this.comput("the with handler");
      return { kind: "handlerEntry", bindings, handler, loc: handler.loc };
    }
    const name = this.cursor.identifier();
    this.cursor.take("=");
    this.requireJoin(name);
    const parameters = this.parameters();
    this.cursor.take(":=");
    return { kind: "joinEntry", name: name.text, parameters, joinBody: this.comput("the join body"), loc: name.loc };
  }

  private requireJoin(name: { readonly text: string }): void { if (!this.cursor.at("join")) {throw this.cursor.error(`'${name.text}' cannot bind a handler; a handler is bound only by destructuring, as '{name: Cap} = handler'`);} this.cursor.take("join"); }

  private withBindings(): readonly WithCapability[] {
    const bindings = this.cursor.delimited("{", "}", () => {
      const name = this.cursor.identifier();
      this.cursor.take(":");
      return { name: name.text, ...this.types.capabilityInstance(), loc: name.loc };
    });
    this.cursor.take("=");
    return bindings;
  }

  private jump(): Comput {
    const start = this.cursor.take("jump");
    const name = this.cursor.identifier();
    return { kind: "jump", name: name.text, arguments: this.arguments("a jump argument"), loc: start.loc };
  }

  private abort(): Comput {
    const start = this.cursor.take("abort");
    return { kind: "abort", value: this.value("the abort value"), loc: start.loc };
  }

  private postfix(): Value | Comput {
    let chain: PostfixChain = { start: this.cursor.current().loc, expression: this.primary(), typeArguments: [] };
    let next = this.postfixStep(chain);
    while (next !== undefined) {
      chain = next;
      next = this.postfixStep(chain);
    }
    if (chain.typeArguments.length > 0) {throw this.cursor.error("type application must be followed by a value argument list");}
    return chain.expression;
  }

  // One postfix form applied to the chain, or undefined when the next token continues no postfix form.
  private postfixStep(chain: PostfixChain): PostfixChain | undefined {
    const token = this.cursor.current();
    if (this.cursor.at("[")) {return { ...chain, typeArguments: this.cursor.delimited("[", "]", () => this.types.type()) };}
    if (token.kind === "tag") {return { ...chain, expression: this.bundleAccess(chain, token) };}
    switch (this.cursor.keyword()) {
      case "(": { return { ...chain, expression: this.call(chain, []), typeArguments: [] };
      }
      case "{": { return { ...chain, expression: this.call(chain, this.capabilityArguments()), typeArguments: [] };
      }
      case "match": { return { ...chain, expression: this.match(asValue(chain.expression, "the match scrutinee", chain.start)) };
      }
      default: { return undefined;
      }
    }
  }

  private bundleAccess(chain: PostfixChain, token: Token): Comput {
    this.cursor.take();
    return { kind: "bundleAccess", bundle: asComput(chain.expression, "the bundle access target", chain.start), tag: token.text, loc: token.loc };
  }

  private call(chain: PostfixChain, capabilityArguments: readonly CapabilityArgument[]): Comput {
    const { expression, typeArguments, start } = chain;
    return { kind: "call", callee: callee(expression, start), typeArguments, capabilityArguments, arguments: this.arguments("a call argument"), loc: expression.loc };
  }

  private capabilityArguments(): readonly CapabilityArgument[] {
    return this.cursor.delimited("{", "}", () => {
      const name = this.types.capabilityInstance();
      this.cursor.take(":");
      return { name: describeCapability(name), capability: this.capabilityVariable(), loc: name.loc };
    });
  }
  // Braces group a capability variable as they group any term, so printed LTIR parses back.
  private capabilityVariable(): string {
    if (!this.cursor.at("{")) { return describeCapability(this.types.capabilityInstance()); }
    this.cursor.take("{");
    const capability = this.capabilityVariable();
    this.cursor.take("}");
    return capability;
  }

  private match(value: Value): Comput {
    const start = this.cursor.take("match");
    const cases = this.cursor.delimited("{", "}", (): MatchCase => {
      const caseToken = this.cursor.take("case");
      const pattern = parsePattern(this.cursor);
      this.cursor.take("=>");
      return { pattern, body: this.comput("a match case body"), loc: caseToken.loc };
    });
    return { kind: "match", value, cases, loc: start.loc };
  }

  private primary(): Value | Comput {
    const token = this.cursor.current();
    const keyword = this.cursor.keyword();
    switch (keyword) {
      case "thunk": { return this.thunk(token);
      }
      case "bundle": { return this.bundle();
      }
      case "handler": { return this.handler();
      }
      case "fn": { return this.functionExpression();
      }
      case "perform": { return this.perform();
      }
      default: { return isValueOperator(keyword) ? this.valueOperator(keyword, token) : this.atom(token);
      }
    }
  }

  private thunk(token: Token): Value {
    this.cursor.take();
    const { loc } = this.cursor.current();
    return { kind: "thunk", body: asComput(this.postfix(), "the thunk operand", loc), loc: token.loc };
  }

  private valueOperator(operator: ValueOperator, token: Token): Value | Comput {
    if (this.cursor.lmir && (operator === "dup" || operator === "drop")) {throw this.cursor.error(`${operator} is not part of LMIR`);}
    this.cursor.take();
    const { loc } = this.cursor.current();
    const value = asValue(this.postfix(), `the ${operator} operand`, loc);
    return { kind: operator, value, loc: token.loc };
  }

  private bundle(): Comput {
    const start = this.cursor.take("bundle");
    return { kind: "bundle", entries: this.bundleEntries("a bundle entry"), loc: start.loc };
  }

  private bundleEntries(slot: string): readonly BundleEntry[] {
    return this.cursor.delimited("{", "}", () => {
      const tag = this.cursor.tag();
      this.cursor.take(":");
      return { tag: tag.text, value: this.comput(slot), loc: tag.loc };
    });
  }

  private handler(): Comput {
    const start = this.cursor.take("handler");
    this.cursor.take("[");
    const result = this.types.type();
    this.cursor.take("]");
    const capabilities = this.cursor.delimited("{", "}", (): HandlerCapability => {
      const capability = this.types.capabilityInstance();
      return { ...capability, entries: this.bundleEntries("a handler clause") };
    });
    return { kind: "handler", result, capabilities, loc: start.loc };
  }

  private functionExpression(): Comput {
    const start = this.cursor.take("fn");
    const aborts = this.cursor.at("!");
    if (aborts) {this.cursor.take("!");}
    if (this.cursor.current().kind === "identifier") {this.cursor.take();}
    return { kind: "function", aborts, ...this.functionDefinition(), loc: start.loc };
  }

  private perform(): Comput {
    const start = this.cursor.take("perform");
    const capability = this.types.capabilityInstance();
    const tag = this.cursor.tag();
    return { kind: "perform", ...capability, tag: tag.text, ...(this.cursor.at("{") ? { capabilityArguments: this.capabilityArguments() } : {}), arguments: this.arguments("an operation argument"), loc: start.loc };
  }

  private atom(token: Token): Value | Comput {
    if (token.kind === "tag") {
      this.cursor.take();
      return { kind: "tag", value: token.text, loc: token.loc };
    }
    if (token.text === "(") {return { kind: "tuple", items: this.cursor.delimited("(", ")", () => this.value("a tuple item")), loc: token.loc };}
    if (token.text === "{") {return this.grouped();}
    const name = this.cursor.valueIdentifier();
    return { kind: "name", name: name.text, loc: name.loc };
  }

  private grouped(): Value | Comput {
    this.cursor.take("{");
    const expression = this.expression();
    this.cursor.take("}");
    return expression;
  }
}

export { ExpressionParser };
