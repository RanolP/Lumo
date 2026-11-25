import type { BundleEntry, BundleTypeEntry, CapabilityArgument, CapabilityDeclaration, Comput, Declaration, EffectReference, FunctionDeclaration, HandlerCapability, LmirProgram, Loc, MatchCase, NameValue, Parameter, Pattern, Program, Type, TypeDeclaration, TypeParameter, Value, WithCapability } from "./syntax.ts";
import { isValue } from "./syntax.ts";

interface Token {
  kind: "identifier" | "valueIdentifier" | "tag" | "symbol" | "eof";
  text: string;
  loc: Loc;
}

export class LtirSyntaxError extends Error {
  readonly loc: Loc;

  constructor(loc: Loc, message: string) {
    super(`${loc.line}:${loc.column}: ${message}`);
    this.name = "LtirSyntaxError";
    this.loc = loc;
  }
}

const asValue = (term: Value | Comput, slot: string, loc: Loc): Value => {
  if (isValue(term)) {return term;}
  throw new LtirSyntaxError(loc, `expected a value for ${slot}, found a computation; bind it with 'let' first`);
};

const asComput = (term: Value | Comput, slot: string, loc: Loc): Comput => {
  if (!isValue(term)) {return term;}
  throw new LtirSyntaxError(loc, `expected a computation for ${slot}, found a value; write 'return <value>'`);
};

// Only a name is forced implicitly as a callee; the checker then requires it to name a global function.
const callee = (term: Value | Comput, loc: Loc): NameValue | Comput => {
  if (term.kind === "name" || !isValue(term)) {return term;}
  throw new LtirSyntaxError(loc, "only a global function name is forced implicitly; force a thunk with '{force f}(...)'");
};

const lex = (source: string): Token[] => {
  const tokens: Token[] = [];
  let offset = 0;
  let line = 1;
  let column = 1;
  const loc = (): Loc => ({ line, column });
  const advance = (): string => {
    const character = source[offset++] ?? "";
    if (character === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
    return character;
  };

  while (offset < source.length) {
    const character = source[offset] ?? "";
    if (/\s/u.test(character)) {
      advance();
      continue;
    }
    const start = loc();
    if (character === "`") {
      let width = 0;
      while (source[offset + width] === "`") {width += 1;}
      for (let index = 0; index < width; index += 1) {advance();}
      const valueStart = offset;
      const delimiter = "`".repeat(width);
      const end = source.indexOf(delimiter, offset);
      if (end === -1) {throw new LtirSyntaxError(start, "unterminated tag");}
      const text = source.slice(valueStart, end);
      while (offset < end + width) {advance();}
      tokens.push({ kind: "tag", text, loc: start });
      continue;
    }
    if (/[A-Za-z_0-9]/u.test(character)) {
      let text = "";
      while (/[A-Za-z_0-9]/u.test(source[offset] ?? "")) {text += advance();}
      tokens.push({ kind: "identifier", text, loc: start });
      continue;
    }
    if (character === "%" && /[0-9]/u.test(source[offset + 1] ?? "")) {
      let text = advance();
      while (/[0-9]/u.test(source[offset] ?? "")) {text += advance();}
      tokens.push({ kind: "valueIdentifier", text, loc: start });
      continue;
    }
    const compound = [":=", "=>", "->"].find((candidate) => source.startsWith(candidate, offset));
    if (compound !== undefined) {
      for (const _ of compound) {advance();}
      tokens.push({ kind: "symbol", text: compound, loc: start });
      continue;
    }
    if ("()[]{},.:|=*".includes(character)) {
      tokens.push({ kind: "symbol", text: advance(), loc: start });
      continue;
    }
    throw new LtirSyntaxError(start, `unexpected character ${JSON.stringify(character)}`);
  }
  tokens.push({ kind: "eof", text: "<eof>", loc: loc() });
  return tokens;
};

class Parser {
  private readonly tokens: Token[];
  private readonly lmir: boolean;
  private index = 0;

  constructor(source: string, lmir = false) {
    this.tokens = lex(source);
    this.lmir = lmir;
  }

  parseProgram(): Program {
    const declarations: Declaration[] = [];
    while (!this.at("<eof>")) {
      if (this.at("type")) {declarations.push(this.parseTypeDeclaration());}
      else if (this.at("cap")) {declarations.push(this.parseCapabilityDeclaration());}
      else if (this.at("fn")) {declarations.push(this.parseFunctionDeclaration());}
      else {throw this.error("expected a top-level 'type', 'cap', or 'fn' declaration");}
    }
    return { declarations };
  }

  private current(): Token {
    const token = this.tokens[this.index] ?? this.tokens.at(-1);
    if (token === undefined) {throw new Error("internal error: lexer produced no EOF token");}
    return token;
  }

  private at(text: string): boolean {
    return this.current().text === text;
  }

  private take(text?: string): Token {
    const token = this.current();
    if (text !== undefined && token.text !== text) {throw this.error(`expected '${text}', found '${token.text}'`);}
    this.index += 1;
    return token;
  }

  private identifier(): Token {
    const token = this.current();
    if (token.kind !== "identifier") {throw this.error(`expected a name, found '${token.text}'`);}
    this.index += 1;
    return token;
  }

  private valueIdentifier(): Token {
    const token = this.current();
    if (token.kind !== "identifier" && token.kind !== "valueIdentifier") {throw this.error(`expected a value name, found '${token.text}'`);}
    if (this.lmir && token.kind === "valueIdentifier") {throw this.error("names beginning with '%' are reserved for LMIR lowering");}
    this.index += 1;
    return token;
  }

  private tag(): Token {
    const token = this.current();
    if (token.kind !== "tag") {throw this.error(`expected a tag, found '${token.text}'`);}
    this.index += 1;
    return token;
  }

  private error(message: string): LtirSyntaxError {
    return new LtirSyntaxError(this.current().loc, message);
  }

  private parseValue(slot: string): Value {
    const { loc } = this.current();
    return asValue(this.parseExpression(), slot, loc);
  }

  private parseComput(slot: string): Comput {
    const { loc } = this.current();
    return asComput(this.parseExpression(), slot, loc);
  }

  private parseTypeParameters(): TypeParameter[] {
    if (!this.at("[")) {return [];}
    this.take("[");
    const parameters: TypeParameter[] = [];
    while (!this.at("]")) {
      const name = this.identifier();
      let kindAnnotation: string | undefined;
      if (this.at(":")) {
        this.take(":");
        const parts: string[] = [];
        while (!this.at(",") && !this.at("]")) {parts.push(this.take().text);}
        kindAnnotation = parts.join(" ");
      }
      parameters.push({ name: name.text, kindAnnotation, loc: name.loc });
      if (!this.at(",")) {break;}
      this.take(",");
    }
    this.take("]");
    return parameters;
  }

  private parseParameters(): Parameter[] {
    this.take("(");
    const parameters: Parameter[] = [];
    while (!this.at(")")) {
      const name = this.valueIdentifier();
      this.take(":");
      parameters.push({ name: name.text, type: this.parseType(), loc: name.loc });
      if (!this.at(",")) {break;}
      this.take(",");
    }
    this.take(")");
    return parameters;
  }

  private parseEffects(): EffectReference[] {
    if (!this.at("{")) {return [];}
    this.take("{");
    const effects: EffectReference[] = [];
    let row: string | undefined;
    while (!this.at("}")) {
      if (this.at(".")) {
        const start = this.take(".");
        this.take(".");
        const name = this.identifier();
        if (row !== undefined) {throw new LtirSyntaxError(start.loc, "an effect set can contain at most one row variable");}
        row = name.text;
        effects.push({ kind: "row", row, loc: start.loc });
        if (!this.at(",")) {break;}
        this.take(",");
        continue;
      }
      const first = this.identifier();
      if (this.at(":")) {
        this.take(":");
        const capability = this.identifier();
        effects.push({ kind: "capability", name: first.text, capability: capability.text, loc: first.loc });
      } else {
        effects.push({ kind: "capability", capability: first.text, loc: first.loc });
      }
      if (!this.at(",")) {break;}
      this.take(",");
    }
    this.take("}");
    return effects;
  }

  private parseCapabilityDeclaration(): CapabilityDeclaration {
    const start = this.take("cap");
    const name = this.identifier();
    this.take("{");
    const entries: BundleTypeEntry[] = [];
    while (!this.at("}")) {
      const tag = this.tag();
      this.take(":");
      const type = this.parseType();
      entries.push({ tag: tag.text, type, loc: tag.loc });
      if (!this.at(",")) {break;}
      this.take(",");
    }
    this.take("}");
    return { kind: "capabilityDeclaration", name: name.text, entries, loc: start.loc };
  }

  private parseCaptures(): string[] {
    if (!this.at("at")) {return [];}
    this.take("at");
    this.take("{");
    const captures: string[] = [];
    while (!this.at("}")) {
      captures.push(this.identifier().text);
      if (!this.at(",")) {break;}
      this.take(",");
    }
    this.take("}");
    return captures;
  }

  private parseTypeDeclaration(): TypeDeclaration {
    const start = this.take("type");
    const name = this.identifier();
    const parameters = this.parseTypeParameters();
    const effectParameters = this.parseEffects().map((effect) => {
      if (effect.kind !== "row") {throw new LtirSyntaxError(effect.loc, `type alias '${name.text}' takes only an effect row parameter such as '..e'`);}
      return effect.row;
    });
    this.take("=");
    return { kind: "typeDeclaration", name: name.text, parameters, effectParameters, body: this.parseType(), loc: start.loc };
  }

  private parseFunctionDeclaration(): FunctionDeclaration {
    const start = this.take("fn");
    const name = this.identifier();
    const typeParameters = this.parseTypeParameters();
    const effects = this.parseEffects();
    const parameters = this.parseParameters();
    this.take(":");
    const result = this.parseType();
    this.take(":=");
    return {
      kind: "functionDeclaration",
      name: name.text,
      typeParameters,
      effects,
      parameters,
      result,
      body: this.parseComput("the function body"),
      loc: start.loc,
    };
  }

  private parseType(): Type {
    if (this.at("forall")) {
      const start = this.take("forall");
      const parameters: TypeParameter[] = [];
      do {
        const name = this.identifier();
        let kindAnnotation: string | undefined;
        if (this.at(":")) {
          this.take(":");
          const parts: string[] = [];
          while (!this.at(",") && !this.at(".")) {parts.push(this.take().text);}
          kindAnnotation = parts.join(" ");
        }
        parameters.push({ name: name.text, kindAnnotation, loc: name.loc });
        if (!this.at(",")) {break;}
        this.take(",");
      } while (true);
      this.take(".");
      const effects = this.parseEffects();
      const body = this.parseType();
      if (body.kind !== "function") {throw this.error("forall must quantify a function type");}
      return { kind: "forall", parameters, body: { ...body, effects }, loc: start.loc };
    }
    if (this.at("mu")) {
      const start = this.take("mu");
      const name = this.identifier();
      this.take(".");
      return { kind: "mu", name: name.text, body: this.parseType(), loc: start.loc };
    }
    if (this.at("{")) {
      const effects = this.parseEffects();
      const body = this.parseTypeTerm();
      if (body.kind !== "function") {throw this.error("an effect set must be followed by a function type");}
      return { ...body, effects };
    }
    const first = this.parseTypeTerm();
    const items = [first];
    while (this.at("|")) {
      this.take("|");
      items.push(this.parseTypeTerm());
    }
    return items.length === 1 ? first : { kind: "union", items, loc: first.loc };
  }

  private parseTypeTerm(): Type {
    const token = this.current();
    if (this.at("thunk")) {
      this.take();
      const effects = this.parseEffects();
      const computation = this.parseTypeTerm();
      const captures = this.parseCaptures();
      // Forcing a function is pure: its effects happen at the call, so `thunk {E} (A) -> B` carries E on the function.
      if (computation.kind === "function" && effects.length > 0) {
        return { kind: "thunk", effects: [], computation: { ...computation, effects: [...computation.effects, ...effects] }, captures, loc: token.loc };
      }
      return { kind: "thunk", effects, computation, captures, loc: token.loc };
    }
    if (this.at("return")) {
      this.take();
      return { kind: "return", value: this.parseType(), loc: token.loc };
    }
    if (this.at("bundle")) {
      this.take();
      this.take("{");
      const entries: BundleTypeEntry[] = [];
      while (!this.at("}")) {
        const tag = this.tag();
        this.take(":");
        entries.push({ tag: tag.text, type: this.parseType(), loc: tag.loc });
        if (!this.at(",")) {break;}
        this.take(",");
      }
      this.take("}");
      return { kind: "bundle", entries, loc: token.loc };
    }
    if (this.at("handler")) {
      this.take();
      this.take("[");
      const result = this.parseType();
      this.take("]");
      const effects = this.parseEffects();
      this.take("for");
      const capabilities = this.parseProvidedCapabilityNames();
      return { kind: "handler", result, effects, capabilities, captures: this.parseCaptures(), loc: token.loc };
    }
    if (token.kind === "tag") {
      this.take();
      return { kind: "tag", value: token.text, loc: token.loc };
    }
    if (this.at("(")) {
      this.take();
      const items: Type[] = [];
      while (!this.at(")")) {
        if (this.current().kind === "identifier" && this.tokens[this.index + 1]?.text === ":") {
          this.take();
          this.take(":");
        }
        items.push(this.parseType());
        if (!this.at(",")) {break;}
        this.take(",");
      }
      this.take(")");
      if (this.at("->")) {
        this.take();
        return { kind: "function", effects: [], parameters: items, result: this.parseType(), loc: token.loc };
      }
      return { kind: "tuple", items, loc: token.loc };
    }
    const name = this.identifier();
    const args: Type[] = [];
    if (this.at("[")) {
      this.take();
      while (!this.at("]")) {
        args.push(this.parseType());
        if (!this.at(",")) {break;}
        this.take(",");
      }
      this.take("]");
    }
    const effectArgs = this.parseAliasEffectArguments();
    return { kind: "name", name: name.text, args, ...(effectArgs === undefined ? {} : { effectArgs }), loc: name.loc };
  }

  // The use-site notation for an alias's effect set argument, `Cb{Log, ..f}`, lives only here so it stays cheap to change.
  private parseAliasEffectArguments(): EffectReference[] | undefined {
    return this.at("{") ? this.parseEffects() : undefined;
  }

  private parseProvidedCapabilityNames(): string[] {
    const capabilities: string[] = [];
    do {
      capabilities.push(this.identifier().text);
      if (!this.at(",")) {break;}
      this.take(",");
    } while (true);
    return capabilities;
  }

  private parseExpression(): Value | Comput {
    const expression = this.parseControlExpression();
    if (!this.at(":")) {return expression;}
    const start = this.take(":");
    const type = this.parseType();
    return isValue(expression) ? { kind: "assertValue", value: expression, type, loc: start.loc } : { kind: "assertComput", value: expression, type, loc: start.loc };
  }

  private parseControlExpression(): Value | Comput {
    const start = this.current();
    if (this.at("let")) {
      this.take();
      const name = this.valueIdentifier();
      this.take("=");
      const value = this.parseComput("the let value");
      this.take("in");
      return { kind: "let", name: name.text, value, body: this.parseComput("the let body"), loc: start.loc };
    }
    if (this.at("join")) {
      this.take();
      const name = this.identifier();
      const parameters = this.parseParameters();
      this.take(":=");
      const joinBody = this.parseComput("the join body");
      this.take("in");
      return { kind: "join", name: name.text, parameters, joinBody, body: this.parseComput("the join continuation"), loc: start.loc };
    }
    if (this.at("with")) {return this.parseWith();}
    if (this.at("jump")) {
      this.take();
      const name = this.identifier();
      return { kind: "jump", name: name.text, arguments: this.parseArguments("a jump argument"), loc: start.loc };
    }
    if (this.at("abort")) {
      this.take();
      return { kind: "abort", value: this.parseValue("the abort value"), loc: start.loc };
    }
    return this.parsePostfixExpression();
  }

  private parseWith(): Comput {
    const start = this.take("with");
    const bindings: WithCapability[] = [];
    if (this.at("{")) {
      this.take("{");
      while (!this.at("}")) {
        const name = this.identifier();
        this.take(":");
        const capability = this.identifier();
        bindings.push({ name: name.text, capability: capability.text, loc: name.loc });
        if (!this.at(",")) {break;}
        this.take(",");
      }
      this.take("}");
      this.take("=");
    }
    const handler = this.parseComput("the with handler");
    this.take("in");
    return { kind: "with", bindings, handler, body: this.parseComput("the with body"), loc: start.loc };
  }

  private parsePostfixExpression(): Value | Comput {
    const { loc } = this.current();
    let expression: Value | Comput = this.parsePrimaryExpression();
    let typeArguments: Type[] = [];
    while (true) {
      if (this.at("[")) {
        this.take();
        typeArguments = [];
        while (!this.at("]")) {
          typeArguments.push(this.parseType());
          if (!this.at(",")) {break;}
          this.take(",");
        }
        this.take("]");
      } else if (this.current().kind === "tag") {
        const tag = this.take();
        expression = { kind: "bundleAccess", bundle: asComput(expression, "the bundle access target", loc), tag: tag.text, loc: tag.loc };
      } else if (this.at("(")) {
        expression = { kind: "call", callee: callee(expression, loc), typeArguments, capabilityArguments: [], arguments: this.parseArguments("a call argument"), loc: expression.loc };
        typeArguments = [];
      } else if (this.at("{")) {
        const capabilityArguments = this.parseCapabilityArguments();
        expression = { kind: "call", callee: callee(expression, loc), typeArguments, capabilityArguments, arguments: this.parseArguments("a call argument"), loc: expression.loc };
        typeArguments = [];
      } else if (this.at("match")) {
        expression = this.parseMatch(asValue(expression, "the match scrutinee", loc));
      } else {
        break;
      }
    }
    if (typeArguments.length > 0) {throw this.error("type application must be followed by a value argument list");}
    return expression;
  }

  private parseCapabilityArguments(): CapabilityArgument[] {
    this.take("{");
    const arguments_: CapabilityArgument[] = [];
    while (!this.at("}")) {
      const name = this.identifier();
      this.take(":");
      const capability = this.parseCapabilityVariable();
      arguments_.push({ name: name.text, capability: capability.text, loc: name.loc });
      if (!this.at(",")) {break;}
      this.take(",");
    }
    this.take("}");
    return arguments_;
  }

  // Braces group a capability variable as they group any term, so printed LTIR parses back.
  private parseCapabilityVariable(): Token {
    if (!this.at("{")) {return this.identifier();}
    this.take("{");
    const capability = this.parseCapabilityVariable();
    this.take("}");
    return capability;
  }

  private parseArguments(slot: string): Value[] {
    this.take("(");
    const args: Value[] = [];
    while (!this.at(")")) {
      args.push(this.parseValue(slot));
      if (!this.at(",")) {break;}
      this.take(",");
    }
    this.take(")");
    return args;
  }

  private parseMatch(value: Value): Comput {
    const start = this.take("match");
    this.take("{");
    const cases: MatchCase[] = [];
    while (!this.at("}")) {
      const caseToken = this.take("case");
      const pattern = this.parsePattern();
      this.take("=>");
      cases.push({ pattern, body: this.parseComput("a match case body"), loc: caseToken.loc });
      if (!this.at(",")) {break;}
      this.take(",");
    }
    this.take("}");
    return { kind: "match", value, cases, loc: start.loc };
  }

  private parsePattern(): Pattern {
    const token = this.current();
    if (token.kind === "tag") {
      this.take();
      return { kind: "tagPattern", value: token.text, loc: token.loc };
    }
    if (this.at("(")) {
      this.take();
      const items: Pattern[] = [];
      while (!this.at(")")) {
        items.push(this.parsePattern());
        if (!this.at(",")) {break;}
        this.take(",");
      }
      this.take(")");
      return { kind: "tuplePattern", items, loc: token.loc };
    }
    const name = this.valueIdentifier();
    return { kind: "capturePattern", name: name.text, loc: name.loc };
  }

  private parsePrimaryExpression(): Value | Comput {
    const token = this.current();
    const unary = new Set(["thunk", "roll", "unroll", "force", "return", "dup", "drop"]);
    if (unary.has(token.text)) {
      if (this.lmir && (token.text === "dup" || token.text === "drop")) {throw this.error(`${token.text} is not part of LMIR`);}
      this.take();
      const { loc } = this.current();
      const operand = this.parsePostfixExpression();
      const slot = `the ${token.text} operand`;
      if (token.text === "thunk") {return { kind: "thunk", body: asComput(operand, slot, loc), loc: token.loc };}
      const value = asValue(operand, slot, loc);
      switch (token.text) {
        case "roll": { return { kind: "roll", value, loc: token.loc };
        }
        case "unroll": { return { kind: "unroll", value, loc: token.loc };
        }
        case "force": { return { kind: "force", value, loc: token.loc };
        }
        case "return": { return { kind: "return", value, loc: token.loc };
        }
        case "dup": { return { kind: "dup", value, loc: token.loc };
        }
        case "drop": { return { kind: "drop", value, loc: token.loc };
        }
      }
      throw this.error("unreachable unary expression");
    }
    if (this.at("bundle")) {return this.parseBundle();}
    if (this.at("handler")) {return this.parseHandler();}
    if (this.at("fn")) {return this.parseFunctionExpression();}
    if (this.at("perform")) {
      const start = this.take("perform");
      const capability = this.identifier();
      const tag = this.tag();
      return { kind: "perform", capability: capability.text, tag: tag.text, arguments: this.parseArguments("an operation argument"), loc: start.loc };
    }
    if (token.kind === "tag") {
      this.take();
      return { kind: "tag", value: token.text, loc: token.loc };
    }
    if (this.at("(")) {
      this.take();
      const items: Value[] = [];
      while (!this.at(")")) {
        items.push(this.parseValue("a tuple item"));
        if (!this.at(",")) {break;}
        this.take(",");
      }
      this.take(")");
      return { kind: "tuple", items, loc: token.loc };
    }
    if (this.at("{")) {
      this.take();
      const expression = this.parseExpression();
      this.take("}");
      return expression;
    }
    const name = this.valueIdentifier();
    return { kind: "name", name: name.text, loc: name.loc };
  }

  private parseBundle(): Comput {
    const start = this.take("bundle");
    this.take("{");
    const entries: BundleEntry[] = [];
    while (!this.at("}")) {
      const tag = this.tag();
      this.take(":");
      entries.push({ tag: tag.text, value: this.parseComput("a bundle entry"), loc: tag.loc });
      if (!this.at(",")) {break;}
      this.take(",");
    }
    this.take("}");
    return { kind: "bundle", entries, loc: start.loc };
  }

  private parseHandler(): Comput {
    const start = this.take("handler");
    this.take("[");
    const result = this.parseType();
    this.take("]");
    this.take("{");
    const capabilities: HandlerCapability[] = [];
    while (!this.at("}")) {
      const capability = this.identifier();
      this.take("{");
      const entries: BundleEntry[] = [];
      while (!this.at("}")) {
        const tag = this.tag();
        this.take(":");
        entries.push({ tag: tag.text, value: this.parseComput("a handler clause"), loc: tag.loc });
        if (!this.at(",")) {break;}
        this.take(",");
      }
      this.take("}");
      capabilities.push({ capability: capability.text, entries, loc: capability.loc });
      if (!this.at(",")) {break;}
      this.take(",");
    }
    this.take("}");
    return { kind: "handler", result, capabilities, loc: start.loc };
  }

  private parseFunctionExpression(): Comput {
    const start = this.take("fn");
    if (this.current().kind === "identifier") {this.take();}
    const typeParameters = this.parseTypeParameters();
    const effects = this.parseEffects();
    const parameters = this.parseParameters();
    this.take(":");
    const result = this.parseType();
    this.take(":=");
    return { kind: "function", typeParameters, effects, parameters, result, body: this.parseComput("the function body"), loc: start.loc };
  }
}

export const parse = (source: string): Program => new Parser(source).parseProgram();
export const parseLmir = (source: string): LmirProgram => new Parser(source, true).parseProgram();
