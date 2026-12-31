import type { Cases } from "#src/syntax.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { dispatch } from "#src/syntax.ts";

// Printing recurses through its case table, so the table and the method that dispatches to it live together.
class TypePrinter {
  private readonly cases: Cases<Type, string> = {
    int: (type) => type.name,
    float: (type) => type.name,
    builtin: (type) => type.name,
    never: () => "!",
    var: (type) => type.name,
    named: (type) => type.args.length === 0 ? type.name : `${type.name}[${this.list(type.args)}]`,
    tag: (type) => `\`${type.value}\``,
    record: (type) => `(${this.list(type.items)})`,
    union: (type) => type.items.map((item) => this.text(item)).join(" | "),
    cell: (type) => `${type.name === undefined ? "cell" : `mu ${type.name}.`} ${this.text(type.body)}`,
    keyed: (type) => type.entries.length === 0 ? "{}" : `{ ${type.entries.map(({ key, type: entry }) => `\`${key}\`: ${this.text(entry)}`).join(", ")} }`,
    cap: (type) => `cap ${type.name}${type.args.length === 0 ? "" : `[${this.list(type.args)}]`}`,
    fn: (type) => `fn${type.aborts ? "!" : ""} ${this.text(type.evidence)} (${this.list(type.parameters)}) -> ${this.text(type.result)}`,
    forall: (type) => `forall ${type.parameters.join(", ")}. ${this.text(type.body)}`,
    boundary: (type) => `boundary ${this.text(type.value)}`,
    hole: (type) => `hole ${this.text(type.value)}`,
    token: (type) => `token ${this.text(type.cell)}`,
  };

  // A union inside another type is parenthesized.
  public text(type: Type): string {
    const text = dispatch(type, this.cases);
    return type.kind === "union" && type.items.length > 1 ? `(${text})` : text;
  }

  private list(types: readonly Type[]): string {
    return types.map((item) => this.text(item)).join(", ");
  }
}

const printer = new TypePrinter();

// A type as `.lipir` text.
const typeText = (type: Type): string => printer.text(type);

export { typeText };
