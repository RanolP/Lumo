import type { CapabilityDeclaration, Declaration, FunctionDeclaration, Program, TypeDeclaration } from "#src/syntax.ts";
import type { Cursor } from "#src/parse/cursor.ts";
import { ExpressionParser } from "#src/parse/expression-parser.ts";
import { LtirSyntaxError } from "#src/parse/syntax-error.ts";
import { TypeParser } from "#src/parse/type-parser.ts";

class DeclarationParser {
  private readonly cursor: Cursor;
  private readonly types: TypeParser;
  private readonly expressions: ExpressionParser;

  public constructor(cursor: Cursor) {
    this.cursor = cursor;
    this.types = new TypeParser(cursor);
    this.expressions = new ExpressionParser(cursor);
  }

  public program(): Program {
    const declarations: Declaration[] = [];
    while (!this.cursor.at("<eof>")) {declarations.push(this.declaration());}
    return { declarations };
  }

  private declaration(): Declaration {
    switch (this.cursor.keyword()) {
      case "type": { return this.typeDeclaration();
      }
      case "cap": { return this.capabilityDeclaration();
      }
      case "fn": { return this.functionDeclaration();
      }
      default: { throw this.cursor.error("expected a top-level 'type', 'cap', or 'fn' declaration");
      }
    }
  }

  private typeDeclaration(): TypeDeclaration {
    const start = this.cursor.take("type");
    const name = this.named();
    const parameters = this.types.typeParameters();
    this.cursor.take("=");
    return { kind: "typeDeclaration", ...name, parameters, body: this.types.type(), loc: start.loc };
  }

  private capabilityDeclaration(): CapabilityDeclaration {
    const start = this.cursor.take("cap");
    const { loc } = this.cursor.current();
    const name = this.named();
    if (name.name === "Abort") {throw new LtirSyntaxError(loc, "Abort is a builtin capability and cannot be declared");}
    const parameters = this.types.typeParameters();
    return { kind: "capabilityDeclaration", ...name, parameters, entries: this.types.operationEntries(), loc: start.loc };
  }

  private functionDeclaration(): FunctionDeclaration {
    const start = this.cursor.take("fn");
    const aborts = this.cursor.at("!");
    if (aborts) {this.cursor.take("!");}
    return { kind: "functionDeclaration", aborts, ...this.named(), ...this.expressions.functionDefinition(), loc: start.loc };
  }

  // A declaration's name and the tag after it, the name its module wrote.
  private named(): { readonly name: string; readonly source?: string } {
    const { text } = this.cursor.identifier();
    return this.cursor.current().kind === "tag" ? { name: text, source: this.cursor.tag().text } : { name: text };
  }
}

export { DeclarationParser };
