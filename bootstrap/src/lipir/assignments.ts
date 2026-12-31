import type { Stmt } from "#src/lipir/syntax.ts";
import { stmtParts } from "#src/lipir/names.ts";

// Where a statement stands: how many came before it, the innermost loop around it, and the block that lists it.
export interface Place { readonly at: number; readonly loop: string | undefined; readonly block: readonly Stmt[] }
export interface Placed<Kind extends Stmt["kind"]> extends Place { readonly stmt: Extract<Stmt, { readonly kind: Kind }> }

// What a function assigns, and where.
export class Assignments {
  public readonly declared = new Map<string, Placed<"let">>();
  public readonly assigned = new Map<string, Placed<"assign">[]>();
  private count = 0;

  public constructor(body: readonly Stmt[]) {
    this.visit(body);
  }

  private visit(block: readonly Stmt[], loop?: string): void {
    for (const stmt of block) {
      this.count += 1;
      const place = { at: this.count, loop, block };
      if (stmt.kind === "let") {this.declared.set(stmt.name, { ...place, stmt });}
      if (stmt.kind === "assign") {this.assigned.set(stmt.name, [...this.assigned.get(stmt.name) ?? [], { ...place, stmt }]);}
      for (const inner of stmtParts(stmt).blocks) {this.visit(inner, stmt.kind === "loop" ? stmt.label : loop);}
    }
  }
}
