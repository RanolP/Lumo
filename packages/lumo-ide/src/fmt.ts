// Lumo-lint fmt: the example rules of tooling.typ (lumo-lint). Only space trivia changes; comments, strings and every other
// Token are written as they were, so formatting twice gives what formatting once gave.
import type { Located, Syntax } from "#ide/syntax.ts";

const indentUnit = "  ";
const openers: ReadonlySet<string> = new Set(["paren_open", "bracket_open", "brace_open", "attribute_open", "elements_open", "string_interpolation", "raw_interpolation"]);
const closers: ReadonlySet<string> = new Set(["paren_close", "bracket_close", "brace_close"]);
// `,` and `:` take no space before them and one after them on the same line.
const punctuation: ReadonlySet<string> = new Set(["comma", "colon"]);
// A line that starts with a fn's `ensures`, an infix operator or a member's `.`, or follows a line that ends with one, continues the expression
// Of the line before it, one level deeper. An enum's variants start with `.` too, and do not continue anything.
const infix = (kind: string): boolean => kind.startsWith("op_") || kind.startsWith("arrow_");
const continues = (previous: Readonly<Located> | undefined, next: Readonly<Located>): boolean => {
  const { kind } = next.token;
  if (kind === "keyword_ensures") { return true; }
  if (kind === "dot") { return next.ancestors.at(-1)?.kind !== "variant"; }
  return infix(kind) || (previous !== undefined && infix(previous.token.kind));
};

// An open bracket remembers the indentation level of the line it was opened on: the lines inside it are one level deeper,
// And a line that starts with its closer is at that level, however many brackets the line opened.
class Formatter {
  private readonly out: string[] = [];
  private readonly open: number[] = [];
  private level = 0;
  private previous: Located | undefined = undefined;

  public format(tokens: readonly Located[]): string {
    const present = tokens.filter((located) => !located.token.missing);
    for (const [index, located] of present.entries()) {
      if (located.token.kind === "space") { this.space(located.token.text, present[index + 1]); } else { this.token(located); }
    }
    return `${this.out.join("").trimEnd()}\n`;
  }

  private space(text: string, next: Located | undefined): void {
    const breaks = text.split("\n").length - 1;
    if (this.previous === undefined) { return; }
    if (breaks > 0) {
      this.lineBreak(breaks, next);
      return;
    }
    const before = next !== undefined && punctuation.has(next.token.kind);
    const after = punctuation.has(this.previous.token.kind);
    const spacing = after ? " " : text;
    this.out.push(before ? "" : spacing);
  }

  private lineBreak(breaks: number, next: Located | undefined): void {
    this.trimLine();
    this.out.push("\n".repeat(breaks));
    if (next === undefined || next.token.kind === "space") { return; }
    const starts = closers.has(next.token.kind) ? this.open.at(-1) : undefined;
    const inner = this.open.at(-1);
    this.level = starts ?? (inner === undefined ? 0 : inner + 1);
    const depth = this.level + Number(continues(this.previous, next));
    this.out.push(indentUnit.repeat(depth));
  }

  private token(located: Located): void {
    const { kind, text } = located.token;
    const previous = this.previous?.token.kind;
    if (previous !== undefined && punctuation.has(previous) && !closers.has(kind) && this.out.at(-1) === this.previous?.token.text) { this.out.push(" "); }
    if (openers.has(kind)) { this.open.push(this.level); }
    if (closers.has(kind)) { this.open.pop(); }
    // A line comment runs to the end of its line, so the spaces it ends in are the line's.
    this.out.push(kind === "comment_line" ? text.trimEnd() : text);
    this.previous = located;
  }

  // Spaces at the end of the line written so far go.
  private trimLine(): void {
    const last = this.out.at(-1);
    if (last !== undefined && /^[ \t]+$/u.test(last)) { this.out.pop(); }
  }
}

// The formatted text, or undefined when the text does not parse: a file with syntax errors is left as it is.
const format = (syntax: Readonly<Syntax>): string | undefined => {
  if (syntax.errors.length > 0) { return undefined; }
  return new Formatter().format(syntax.tokens);
};

export { format };
