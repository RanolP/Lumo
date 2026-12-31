import type { Binder, Expr, LipirFunction, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Expressions, Statements, Variable } from "#src/target/c-emitting.ts";
import { abortC, returnC } from "#src/target/c-types.ts";
import { addressOf, dropValue, dupValue, generic, held, witness } from "#src/target/c-values.ts";
import { functionShape, localName, prototype } from "#src/target/c-program.ts";
import type { CProgram } from "#src/target/c-program.ts";
import type { CSignature } from "#src/target/c-types.ts";
import type { CValue } from "#src/target/c-values.ts";
import { joined } from "#src/target/c-operands.ts";
import { typeOf } from "#src/lipir/typing.ts";

// A C function's frame (lipir.typ 백엔드 C): its locals and the variables they hold, the memory of its frame cells,
// And its ways out, which drop what it borrows and release the tokens it holds.

// The tokens a body declares, which the C function declares up front so every way out can release them.
const tokensOf = (body: readonly Stmt[]): readonly string[] => body.flatMap((stmt): readonly string[] => {
  if (stmt.kind === "dropReuse" || stmt.kind === "unrollReuse") {return [stmt.token];}
  if (stmt.kind === "switch") {return stmt.cases.flatMap(({ body: inner }) => tokensOf(inner));}
  if (stmt.kind === "loop") {return tokensOf(stmt.body);}
  return stmt.kind === "catch" ? [...tokensOf(stmt.body), ...tokensOf(stmt.handler)] : [];
});

const abortedName = "lumo_aborted";
const abortedDeclaration = `const LumoBoundary *${abortedName} = NULL;`;

class FunctionFrame implements Statements {
  public readonly types: CProgram["types"];
  public readonly witnesses: Map<string, string>;
  public readonly program: Readonly<CProgram>;
  public readonly item: Readonly<LipirFunction>;
  public readonly shape: CSignature;
  public readonly variables = new Map<string, Variable>();
  // The catch labels an abort goes to, innermost last.
  public readonly catches: string[] = [];
  // The parameters the function borrows, which it drops on every way out.
  public readonly borrowedParameters: CValue[] = [];
  // Each token's Block length, when it is a C constant, and the tag a variable's cell was built with.
  public readonly tokenLayouts = new Map<string, string | undefined>();
  public readonly cellTags = new Map<string, string>();
  // The evidence slot a variable holds, so a tail call that hands its evidence on unchanged can pass the record it got.
  public readonly slotAliases = new Map<string, string>();
  private readonly lines: string[] = [];
  // The memory of the frame cells the function makes, declared first so it outlives the blocks that make them.
  private readonly frame: string[] = [];
  protected readonly calls: Expressions;

  public constructor(program: Readonly<CProgram>, item: Readonly<LipirFunction>, expressions: (owner: Readonly<Statements>) => Expressions) {
    this.program = program;
    this.types = program.types;
    this.item = item;
    this.shape = functionShape(program, item);
    const bound = program.bound.get(item.name) ?? 0;
    this.witnesses = new Map(item.typeParameters.map((name, index) => [name, index < bound ? `((const LumoEnv *)self)->types[${index}]` : `type_${index - bound}`]));
    this.calls = expressions(this);
  }

  public line(...lines: readonly string[]): void {
    this.lines.push(...lines);
  }

  public define(...lines: readonly string[]): void {
    this.program.define(...lines);
  }

  // Memory of `length` bytes in the frame for a frame cell (lipir.typ 프레임 셀).
  public frameMemory(length: string): string {
    const name = this.types.fresh("frame");
    this.frame.push(`_Alignas(max_align_t) unsigned char ${name}[${length}];`);
    return name;
  }

  // A cap struct in the frame.
  public frameCap(struct: string): string {
    const name = this.types.fresh("frame_cap");
    this.frame.push(`${struct} ${name};`);
    return name;
  }

  public lookup(name: string): Variable {
    const found = this.variables.get(name);
    if (found === undefined) {throw new Error(`internal error: C variable ${name} is not declared`);}
    return found;
  }

  public typeOf(expr: Expr): Type {
    const variables = new Map(Array.from(this.variables.keys(), (name) => [name, this.lookup(name).value.type] as const));
    return typeOf(expr, { declarations: this.types.declared, functions: this.program.functions, variables, fail: (message) => {throw new Error(`internal error: C typing: ${message}`);} });
  }

  // The values a way out owes, which it drops unless it only borrows them.
  public dropOwed(owed: readonly string[]): void {
    for (const name of owed) {
      const variable = this.lookup(name);
      if (!variable.borrowed) {dropValue(this, variable.value);}
    }
  }

  public bind(binder: Readonly<Binder>, value: CValue, borrowed: boolean): void {
    this.variables.set(binder.name, { value: { ...value, type: binder.type }, borrowed });
  }

  // A value of type `type` the code may keep: converted, and counted once more when the expression only lends it.
  // `stored` marks a place a witness drops, such as a field or an environment, where caps are counted too.
  public take(expr: Expr, type: Type, stored: boolean): CValue {
    const { value, owned } = this.calls.expr(expr, type);
    return this.calls.convert(owned ? value : dupValue(this, value, stored), type);
  }

  // Every way out of the function drops what it borrows and releases the tokens it holds.
  public exit(): void {
    for (const value of this.borrowedParameters) {dropValue(this, value);}
    for (const token of new Set(tokensOf(this.item.body))) {this.line(`lumo_release(${localName(token)});`);}
  }

  // The local that carries an abort's boundary to the catch it goes to, declared up front so every catch reads it.
  public abortedLocal(): string {
    if (!this.frame.includes(abortedDeclaration)) {this.frame.push(abortedDeclaration);}
    return abortedName;
  }

  // An abort to `boundary` leaves for the innermost catch, or out of the function, which returns the boundary.
  public propagate(boundary: string): void {
    const target = this.catches.at(-1);
    if (target !== undefined) {
      this.toCatch(target, boundary);
      return;
    }
    // A function that may not abort runs this only where no abort reaches, as a catch's way on for another boundary;
    // Should one reach it, the program traps.
    if (!this.shape.aborts) {
      this.line("lumo_trap();");
      return;
    }
    this.exit();
    this.line(abortC(this.shape, boundary));
  }

  // The catch at `target` reads the boundary from the frame's aborted local.
  private toCatch(target: string, boundary: string): void {
    if (boundary !== abortedName) {this.line(`${this.abortedLocal()} = ${boundary};`);}
    this.line(`goto ${target};`);
  }

  // The C function, once its statements are emitted.
  protected render(): string {
    return `${prototype(this.program, this.item)} {\n${[...this.frame, ...this.lines].map((text) => `  ${text}`).join("\n")}\n}`;
  }

  protected returned(value: CValue): void {
    const kept = held(this, value);
    this.exit();
    if (this.shape.result.native === undefined) {
      this.line(`memcpy(output, ${addressOf(kept)}, (${witness(this, this.item.result)})->size);`, returnC(this.shape, ""));
      return;
    }
    this.line(returnC(this.shape, generic(kept.ctype) ? `*(${this.shape.result.native} *)${kept.expression}` : kept.expression));
  }

  protected prologue(): void {
    for (const [index, binder] of (this.item.environment ?? []).entries()) {
      const capture = `lumo_capture((const LumoEnv *)self, ${index})`;
      this.local(binder, generic(this.types.lower(binder.type)) ? `(unsigned char *)${capture}` : `*(${this.types.lower(binder.type).native} *)${capture}`, true);
    }
    const evidence = this.types.lower(this.item.evidence.type);
    this.local(this.item.evidence, `(${evidence.native})evidence`, true);
    this.parameters();
    for (const token of new Set(tokensOf(this.item.body))) {this.line(`LumoHeader *${localName(token)} = NULL;`);}
  }

  // The parameters; the function drops those it borrows on every way out.
  private parameters(): void {
    this.line(...joined(this.shape));
    for (const [index, binder] of this.item.parameters.entries()) {
      const value = this.local(binder, generic(this.types.lower(binder.type)) ? `(unsigned char *)arg_${index}` : `arg_${index}`, binder.borrowed === true);
      if (binder.borrowed === true) {this.borrowedParameters.push(value);}
    }
  }

  // A variable bound to a C expression: a native value is copied into a local, and a type parameter's bytes are pointed at.
  protected local(binder: Readonly<Binder>, expression: string, borrowed: boolean): CValue {
    const ctype = this.types.lower(binder.type);
    const name = localName(binder.name);
    this.line(`${generic(ctype) ? "unsigned char *" : `${ctype.native} `}${name} = ${expression};`);
    const value = { expression: name, type: binder.type, ctype };
    this.bind(binder, value, borrowed);
    return value;
  }
}

export { FunctionFrame };
