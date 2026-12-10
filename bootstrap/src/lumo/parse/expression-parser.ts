import type { ArithmeticOperator, ChosenImpl, ComparisonOperator, ElementsPrefix, Expression, Statement, StringPart } from "#src/lumo/syntax.ts";
import type { Cursor } from "#src/lumo/parse/cursor.ts";
import { ImplParser } from "#src/lumo/parse/impl-parser.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import { PatternParser } from "#src/lumo/parse/pattern-parser.ts";
import type { StringLiteral } from "#src/lumo/lex/strings.ts";
import type { Token } from "#src/lumo/lex/tokens.ts";
import { TypeParser } from "#src/lumo/parse/type-parser.ts";
import { createCursor } from "#src/lumo/parse/cursor.ts";

const comparisonOperators: readonly ComparisonOperator[] = ["==", "!=", "<=", ">=", "<", ">"];

export const ExpressionParser = class {
  private readonly cursor: Cursor;
  private readonly types: InstanceType<typeof TypeParser>;
  public constructor(cursor: Cursor) { this.cursor = cursor; this.types = new TypeParser(cursor); }

  public expression(allowRecordConstruction = true): Expression {
    const target = this.comparison(allowRecordConstruction);
    if (!this.cursor.eat("=")) { return target; }
    return { kind: "assign", target, value: this.expression(allowRecordConstruction), loc: target.loc };
  }

  // `mut m.conn` passes a place to a mut parameter, `let rest` a new name to a let parameter.
  private argument(): Expression {
    const { loc } = this.cursor.peek() ?? { loc: this.cursor.loc() };
    if (this.cursor.eat("mut")) { return { kind: "modeArgument", mode: "mut", place: this.postfix(false), loc }; }
    if (!this.cursor.eat("let")) { return this.expression(); }
    const name = this.cursor.identifier();
    return { kind: "modeArgument", mode: "let", place: { kind: "identifier", name: name.text, loc: name.loc }, loc };
  }

  // Comparisons bind looser than `+` and do not chain: `a < b < c` is an error, as in Rust.
  private comparison(allowRecordConstruction: boolean): Expression {
    const left = this.add(allowRecordConstruction);
    const operator = comparisonOperators.find((candidate) => this.cursor.at(candidate));
    if (operator === undefined) { return left; }
    this.cursor.take();
    const right = this.add(allowRecordConstruction);
    if (comparisonOperators.some((candidate) => this.cursor.at(candidate))) { return this.cursor.fail("comparisons do not chain; use parentheses"); }
    return { kind: "comparison", operator, left, right, loc: left.loc };
  }

  // `+` and `-` bind alike and group to the left: `a - b + c` is `(a - b) + c`.
  private add(allowRecordConstruction: boolean): Expression {
    let left = this.multiply(allowRecordConstruction);
    for (let operator = this.arithmeticOperator(["+", "-"]); operator !== undefined; operator = this.arithmeticOperator(["+", "-"])) {
      left = { kind: "add", operator, left, right: this.multiply(allowRecordConstruction), loc: left.loc };
    }
    return left;
  }

  // `*`, `/` and `%` bind tighter than `+` and group to the left: `a / b * c` is `(a / b) * c`.
  private multiply(allowRecordConstruction: boolean): Expression {
    let left = this.postfix(allowRecordConstruction);
    for (let operator = this.arithmeticOperator(["*", "/", "%"]); operator !== undefined; operator = this.arithmeticOperator(["*", "/", "%"])) {
      left = { kind: "add", operator, left, right: this.postfix(allowRecordConstruction), loc: left.loc };
    }
    return left;
  }

  private arithmeticOperator(operators: readonly ArithmeticOperator[]): ArithmeticOperator | undefined {
    const operator = operators.find((candidate) => this.cursor.at(candidate));
    if (operator !== undefined) { this.cursor.take(); }
    return operator;
  }

  private postfix(allowRecordConstruction: boolean): Expression {
    let expression = this.primary(allowRecordConstruction);
    for (let next = this.postfixStep(expression, allowRecordConstruction); next !== undefined; next = this.postfixStep(expression, allowRecordConstruction)) { expression = next; }
    return expression;
  }

  // One call, member, index or element literal after an expression, if one follows.
  private postfixStep(expression: Expression, allowRecordConstruction: boolean): Expression | undefined {
    if (this.cursor.eat("(")) { return { kind: "call", callee: expression, arguments: this.cursor.list(")", () => this.argument()), loc: expression.loc }; }
    if (this.cursor.at("[")) { return this.bracketed(expression); }
    if (this.cursor.at("#{")) { return this.elements({ path: this.prefixPath(expression), arguments: undefined }, expression.loc); }
    return this.cursor.eat(".") ? this.member(expression, allowRecordConstruction) : undefined;
  }

  // `t.0` reads a position; `a.f`, `a.f(…)` and `m.T { … }` are dotted.
  private member(expression: Expression, allowRecordConstruction: boolean): Expression {
    const position = this.cursor.peek();
    if (position?.kind !== "position") { return this.dotted(expression, allowRecordConstruction); }
    this.cursor.take();
    return { kind: "position", receiver: expression, index: Number(position.text), loc: expression.loc };
  }

  // `v[i]` indexes; `Vec[i32]#{…}` gives an element literal's prefix its type arguments, told apart by the `#{` after `]`.
  private bracketed(receiver: Expression): Expression {
    if (this.typeArgumentsAhead()) {
      this.cursor.expect("[");
      return this.elements({ path: this.prefixPath(receiver), arguments: this.cursor.list("]", () => this.types.type()) }, receiver.loc);
    }
    this.cursor.expect("[");
    const index = this.expression();
    this.cursor.expect("]");
    return { kind: "coreOperation", capability: "Index", member: "index", arguments: [receiver, index], loc: receiver.loc };
  }

  // Whether the `[…]` ahead is followed by `#{`.
  private typeArgumentsAhead(): boolean {
    let depth = 0;
    let ahead = 0;
    for (let token = this.cursor.peek(); token !== undefined; token = this.cursor.peek(ahead)) {
      const text = token.kind === "punctuation" ? token.text : "";
      depth += Number(text === "[") - Number(text === "]");
      if (depth === 0) { return this.cursor.peek(ahead + 1)?.text === "#{"; }
      ahead += 1;
    }
    return false;
  }

  // An element literal's prefix names a type: `Vec` or `util.Vec`.
  private prefixPath(expression: Expression): Expression {
    const path = expression.kind === "identifier" || (expression.kind === "dottedAccess" && expression.receiver.kind === "identifier");
    return path ? expression : this.cursor.fail("an element literal's prefix is a type, such as Vec or util.Vec");
  }

  // `#{a, b}`, with a trailing comma allowed, or `#{x; n}`.
  private elements(prefix: ElementsPrefix | undefined, loc: Loc): Expression {
    this.cursor.expect("#{");
    if (this.cursor.eat("}")) { return { kind: "elements", prefix, elements: [], count: undefined, loc }; }
    const first = this.expression();
    const count = this.cursor.eat(";") ? this.expression() : undefined;
    if (count !== undefined || !this.cursor.eat(",")) { this.cursor.expect("}"); return { kind: "elements", prefix, elements: [first], count, loc }; }
    return { kind: "elements", prefix, elements: [first, ...this.cursor.list("}", () => this.expression())], count: undefined, loc };
  }

  private dotted(receiver: Expression, allowRecordConstruction: boolean): Expression {
    const { loc } = receiver;
    const member = this.cursor.identifier().text;
    if (this.cursor.eat("(")) { return { kind: "dottedCall", receiver, member, arguments: this.cursor.list(")", () => this.argument()), loc }; }
    if (allowRecordConstruction && this.cursor.at("{")) { return this.record(receiver, member); }
    return { kind: "dottedAccess", receiver, member, loc };
  }

  private record(receiver: Expression, member: string): Expression {
    this.cursor.expect("{");
    if (this.cursor.at("}")) { return this.cursor.fail("a variant without fields is written without () or {}"); }
    const fields = this.cursor.list("}", () => {
      const name = this.cursor.identifier();
      this.cursor.expect(":");
      return { name: name.text, value: this.expression(), loc: name.loc };
    });
    return { kind: "recordConstruction", receiver, member, fields, loc: receiver.loc };
  }

  private primary(allowRecordConstruction: boolean): Expression {
    const token = this.cursor.peek();
    if (token?.kind === "integer" || token?.kind === "real") { this.cursor.take(); return token; }
    if (token?.kind === "string") { return this.string(token); }
    if (token?.kind === "identifier") { return this.identifier(token, allowRecordConstruction); }
    return this.compound();
  }

  // `Point { x: 1 }` builds a struct, which is `Point.Point { x: 1 }`.
  private identifier(token: Extract<Token, { readonly kind: "identifier" }>, allowRecordConstruction: boolean): Expression {
    this.cursor.take();
    const identifier: Expression = { kind: "identifier", name: token.text, loc: token.loc };
    return allowRecordConstruction && this.cursor.at("{") ? this.record(identifier, token.text) : identifier;
  }

  private compound(): Expression {
    const parsers = { match: (): Expression => this.match(), fn: (): Expression => this.closure(), "(": (): Expression => this.parenthesized(), "{": (): Expression => this.block() };
    const opener = (["match", "fn", "(", "{"] as const).find((candidate) => this.cursor.at(candidate));
    if (this.cursor.at("with")) { return this.cursor.fail("a with is a statement of a block"); }
    if (this.cursor.at("abort")) { const { loc } = this.cursor.expect("abort"); return { kind: "abort", value: this.expression(), loc }; }
    if (this.cursor.at("#{")) { return this.elements(undefined, this.cursor.loc()); }
    return opener === undefined ? this.cursor.fail("expected an expression") : parsers[opener]();
  }

  // `with Cap[A] = name();` or `with Cap[A] { fn … };` in a block holds the block's rest, the statements after it and the
  // Result, as its body.
  private with(): Expression {
    const { loc } = this.cursor.expect("with");
    const binding = this.chosenImpl();
    this.cursor.expect(";");
    const body = this.blockRest(loc);
    if (body.kind === "block" && body.statements.length === 0 && body.result === undefined) { throw new LumoSyntaxError(loc, "a with is followed by the statements it applies to"); }
    return { kind: "with", binding, body, loc };
  }

  // `PartialOrd[i64] = util.descending()`, or an impl written in place, `AllocError abort Option[T] { fn! … }`.
  private chosenImpl(): ChosenImpl {
    const instance = this.types.type();
    const impls = new ImplParser(this.cursor, () => this.expression());
    if (!this.cursor.eat("=")) {
      const abort = this.cursor.eat("abort") ? this.types.type() : undefined;
      return { kind: "inlineChoice", instance, abort, ...impls.implBody(), loc: instance.loc };
    }
    const path = [this.cursor.identifier().text];
    while (this.cursor.eat(".")) { path.push(this.cursor.identifier().text); }
    impls.emptyParameters();
    return { kind: "namedChoice", instance, path, loc: instance.loc };
  }

  private match(): Expression {
    const { loc: matchLoc } = this.cursor.expect("match");
    const subject = this.expression(false);
    this.cursor.expect("{");
    const arms = this.cursor.list("}", () => {
      const loc = this.cursor.loc();
      const pattern = new PatternParser(this.cursor).pattern();
      this.cursor.expect("=>");
      return { pattern, body: this.expression(), loc };
    });
    return { kind: "match", subject, arms, loc: matchLoc };
  }

  private string(token: StringLiteral): Expression {
    this.cursor.take();
    const parts = token.parts.map((part): StringPart => {
      if (part.kind === "literal") { return part; }
      // Interpolations are single-line; the retained text excludes the closing parenthesis.
      const eof = { line: part.loc.line, column: part.loc.column + token.hashes.length + "#(".length + part.text.length };
      const inner = createCursor(part.tokens, eof);
      const expression = new ExpressionParser(inner).expression();
      if (inner.peek() !== undefined) { return inner.fail("expected the end of interpolation"); }
      return { kind: "interpolation", text: part.text, expression, loc: part.loc };
    });
    return { ...token, parts };
  }

  private closure(): Expression {
    const { loc } = this.cursor.expect("fn");
    const signature = this.types.signature(loc, "declaration");
    this.cursor.expect("=");
    return { kind: "closure", ...signature, body: this.expression() };
  }

  private parenthesized(): Expression {
    const { loc } = this.cursor.expect("(");
    if (this.cursor.eat(")")) { return { kind: "unit", loc }; }
    const expression = this.expression();
    if (this.cursor.eat(",")) { return { kind: "tuple", elements: [expression, ...this.cursor.list(")", () => this.expression())], loc }; }
    this.cursor.expect(")");
    return expression;
  }

  private block(): Expression {
    const { loc } = this.cursor.expect("{");
    return this.blockRest(loc);
  }

  // The statements and result of a block whose `{` is read, through its `}`.
  private blockRest(loc: Loc): Expression {
    const statements: Statement[] = [];
    while (!this.cursor.eat("}")) {
      const next = this.statement(statements, loc);
      if (next.kind === "ended") { return next.block; }
      statements.push(next.statement);
    }
    return { kind: "block", statements, result: undefined, loc };
  }

  // Reads one statement of a block, or the block's end: its result, or a with that holds the rest.
  private statement(statements: readonly Statement[], loc: Loc): { readonly kind: "ended"; readonly block: Expression } | { readonly kind: "statement"; readonly statement: Statement } {
    if (this.cursor.at("with")) { return { kind: "ended", block: { kind: "block", statements, result: this.with(), loc } }; }
    if (this.cursor.at("let")) { return { kind: "statement", statement: this.binding() }; }
    const expression = this.expression();
    if (!this.cursor.eat(";")) { return { kind: "ended", block: this.blockResult(statements, expression, loc) }; }
    return { kind: "statement", statement: { kind: "expressionStatement", expression, loc: expression.loc } };
  }

  private blockResult(statements: readonly Statement[], result: Expression, loc: Loc): Expression {
    this.cursor.expect("}");
    return { kind: "block", statements, result, loc };
  }

  private binding(): Extract<Statement, { readonly kind: "let" }> {
    const { loc } = this.cursor.expect("let");
    const pattern = new PatternParser(this.cursor).pattern();
    const type = this.cursor.eat(":") ? this.types.type() : undefined;
    this.cursor.expect("=");
    const value = this.expression();
    this.cursor.expect(";");
    return { kind: "let", pattern, type, value, loc };
  }
};
