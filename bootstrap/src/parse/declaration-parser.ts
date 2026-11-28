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
    const name = this.cursor.identifier();
    const parameters = this.types.typeParameters();
    const effectParameters = this.types.effects().map((effect) => {
      if (effect.kind !== "row") {throw new LtirSyntaxError(effect.loc, `type alias '${name.text}' takes only an effect row parameter such as '..e'`);}
      return effect.row;
    });
    this.cursor.take("=");
    return { kind: "typeDeclaration", name: name.text, parameters, effectParameters, body: this.types.type(), loc: start.loc };
  }

  private capabilityDeclaration(): CapabilityDeclaration {
    const start = this.cursor.take("cap");
    const name = this.cursor.identifier();
    if (name.text === "Abort") {throw new LtirSyntaxError(name.loc, "Abort is a builtin capability and cannot be declared");}
    const parameters = this.types.typeParameters();
    return { kind: "capabilityDeclaration", name: name.text, parameters, entries: this.types.operationEntries(), loc: start.loc };
  }

  private functionDeclaration(): FunctionDeclaration {
    const start = this.cursor.take("fn");
    const name = this.cursor.identifier();
    return { kind: "functionDeclaration", name: name.text, ...this.expressions.functionDefinition(), loc: start.loc };
  }
}

export { DeclarationParser };
