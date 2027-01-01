import type { At, Computed, Controlled, Lifted, Projection, Scope, Simple } from "#src/lipir/projection.ts";
import type { Binder, Expr, LipirFunction, Program, Stmt, Type, TypeDeclaration } from "#src/lipir/syntax.ts";
import type { Cases, Type as LtirType } from "#src/syntax.ts";
import type { TypedComput, TypedFunctionDeclaration, TypedProgram, TypedValue } from "#src/typing/typed.ts";
import { bindingsOf, finish, isSimple, lookup, noBindings, numberLiteral, owedOf, returned, strip, unit, variable } from "#src/lipir/projection.ts";
import { capabilityOf, evidenceOf, evidenceRecord } from "#src/lipir/evidence.ts";
import { dispatch, made } from "#src/syntax.ts";
import { functionBody, jumpStmts, letStmts, matchStmts } from "#src/lipir/control.ts";
import { handlerExpr, withStmts } from "#src/lipir/effects.ts";
import { freeVariables } from "#src/lipir/names.ts";
import { lowerDeclarations } from "#src/lipir/lower-type.ts";
import { signature } from "#src/lipir/signature.ts";

// The projection LTIR → LIPIR (lipir.typ 투영). Every function and thunk becomes a top-level function that takes its
// Environment, an evidence record and its parameters; a with becomes a catch around the handlers it installs and a loop
// Over its joins; a self call under a constructor fills the hole the previous round left. Every variable it makes has
// The LIPIR type of the LTIR term it holds.

// A function or thunk body starts a new frame: no join of its maker is reachable from it, but an abort in it still leaves
// The boundary its maker's handler was installed under.
const frame = (scope: Readonly<Scope>): Scope => ({ ...bindingsOf(scope), loops: new Map(), typeParameters: scope.typeParameters, ...scope.boundary && { boundary: scope.boundary } });

// A global function's type as a value: polymorphic over its type parameters.
const valueType = (declaration: TypedFunctionDeclaration): LtirType => {
  const body: LtirType = made({ kind: "function", aborts: declaration.aborts, parameters: declaration.parameters.map(({ name, type }) => ({ name, type })), effects: declaration.effects, result: declaration.result });
  return declaration.typeParameters.length === 0 ? body : made({ kind: "forall", parameters: declaration.typeParameters, body });
};

const fnOf = (type: Type, what: string): Extract<Type, { readonly kind: "fn" }> => {
  if (type.kind !== "fn") {throw new Error(`internal error: ${what} has no function type`);}
  return type;
};

// What a call that may abort drops on its way out.
const owing = (node: Readonly<{ readonly mayAbort: boolean; readonly abortOwed?: readonly string[] }>, scope: Readonly<Scope>): { readonly owed?: readonly string[] } => {
  const owed = node.mayAbort ? owedOf(node.abortOwed, scope) : [];
  return owed.length === 0 ? {} : { owed };
};

class Projector implements Projection {
  public readonly lowering: Projection["lowering"];
  public readonly declarations: Projection["declarations"];
  private next = 0;
  private readonly functions: LipirFunction[] = [];
  private readonly locals = new Map<string, Type>();
  private readonly globals: ReadonlyMap<string, TypedFunctionDeclaration>;
  private readonly globalThunks = new Map<string, Expr>();

  private readonly controls: Cases<Controlled, (at: At) => readonly Stmt[]> = {
    let: (node) => (at) => letStmts(node, at, this),
    match: (node) => (at) => matchStmts(node, at, this),
    jump: (node) => (at) => jumpStmts(node, at.scope, this),
    with: (node) => (at) => withStmts(node, at, this),
    assertComput: (node) => (at) => this.comput(node.value, at),
    abort: (node) => ({ scope }) => {
      if (scope.boundary === undefined) {throw new Error("internal error: checked abort has no handler boundary");}
      return [{ kind: "abort", boundary: scope.boundary, value: this.value(node.value, scope) }];
    },
  };

  private readonly simples: Cases<Simple, (scope: Readonly<Scope>) => Computed> = {
    force: (node) => (scope) => ({ stmts: [], expr: { kind: "callRef", callee: this.value(node.value, scope), typeArguments: [], evidence: evidenceRecord(node.evidence, scope, this.lowering.aliases), arguments: [], aborts: node.mayAbort, ...owing(node, scope) } }),
    return: (node) => (scope) => ({ stmts: [], expr: this.value(node.value, scope) }),
    dup: (node) => (scope) => {
      const value = this.value(node.value, scope);
      return { stmts: [{ kind: "dup", value }], expr: value };
    },
    drop: (node) => (scope) => ({ stmts: [{ kind: "drop", value: this.value(node.value, scope) }], expr: unit }),
    call: (node) => (scope) => this.call(node, scope),
    perform: (node) => (scope) => {
      const capability = capabilityOf(scope, { capability: node.capability, ...node.args === undefined ? {} : { args: node.args } }, this.lowering.aliases) ?? (node.evidence === undefined ? undefined : evidenceOf(node.evidence, scope, this.lowering.aliases));
      if (capability === undefined) {throw new Error("internal error: a perform without a capability variable has no evidence");}
      return { stmts: [], expr: { kind: "callRef", callee: { kind: "slot", record: capability, key: node.tag }, typeArguments: [], evidence: evidenceRecord(node.operationEvidence, scope, this.lowering.aliases), arguments: node.arguments.map((argument) => this.value(argument, scope)), aborts: node.mayAbort, ...owing(node, scope) } };
    },
    bundleAccess: (node) => (scope) => {
      const bundle = this.bound(node.bundle, scope, "bundle");
      return { stmts: bundle.stmts, expr: { kind: "slot", record: bundle.expr, key: node.tag } };
    },
    bundle: (node) => (scope) => {
      const values = node.entries.map((entry) => ({ key: entry.tag, value: this.bound(entry.value, scope, "entry") }) as const);
      return { stmts: values.flatMap(({ value }) => value.stmts), expr: { kind: "keyed", entries: values.map(({ key, value }) => ({ key, value: value.expr })) } };
    },
    handler: (node) => (scope) => ({ stmts: [], expr: handlerExpr(node, scope, this) }),
    function: (node) => (scope) => {
      const shape = signature(node, frame(scope), this);
      const own = shape.scope.typeParameters.slice(scope.typeParameters.length);
      return { stmts: [], expr: this.lift("function", { evidence: shape.evidence, parameters: shape.parameters, result: shape.result, aborts: node.aborts, own, ...scope.alloc && { alloc: scope.alloc }, body: [...shape.setup, ...this.comput(node.body, { scope: shape.scope, dest: returned })] }, scope.typeParameters) };
    },
  };

  public constructor(program: TypedProgram, lowered: Readonly<Pick<Projection, "lowering" | "declarations">>) {
    this.lowering = lowered.lowering;
    this.declarations = lowered.declarations;
    this.globals = new Map(program.declarations.flatMap((declaration) => declaration.kind === "functionDeclaration" ? [[declaration.name, declaration] as const] : []));
  }

  public functionsOf(declarations: readonly TypedFunctionDeclaration[]): readonly LipirFunction[] {
    for (const declaration of declarations) {this.declaration(declaration);}
    return this.functions;
  }

  public fresh(prefix: string): string {
    const id = this.next;
    this.next += 1;
    return `${prefix}_${id}`;
  }

  public local(prefix: string, type: Type): string {
    const name = this.fresh(prefix);
    this.locals.set(name, type);
    return name;
  }

  public lift(prefix: string, { own = [], alloc, ...shape }: Lifted, typeParameters: readonly string[]): Expr {
    const name = `%${this.fresh(prefix)}`;
    const environment = freeVariables(shape.body, [shape.evidence.name, ...shape.parameters.map((parameter) => parameter.name)]).map((free): Binder => ({ name: free, type: this.typeOf(free) }));
    this.functions.push({ name, typeParameters: [...typeParameters, ...own], ...environment.length === 0 ? {} : { environment }, ...shape });
    return { kind: "closure", code: name, ...typeParameters.length === 0 ? {} : { typeArguments: typeParameters.map((parameter): Type => ({ kind: "var", name: parameter })) }, ...environment.length === 0 ? {} : { environment: environment.map((free) => variable(free.name)), ...alloc && { alloc } } };
  }

  public value(node: TypedValue, scope: Readonly<Scope>): Expr {
    switch (node.kind) {
      case "name": { return scope.env.get(node.name) ?? this.globalValue(node.name);
      }
      case "tag": { return { kind: "tag", value: node.value };
      }
      case "tuple": { return { kind: "record", items: node.items.map((item) => this.value(item, scope)), ...node.items[0]?.kind === "tag" && { variant: true } };
      }
      // A thunk reads the evidence of the function that made it, so it ignores the record it is forced with.
      case "thunk": {
        const type = fnOf(this.lowering.lower(node.type), "a thunk");
        return this.lift("thunk", { ...node.allocator !== undefined && { alloc: evidenceOf(node.allocator, scope, this.lowering.aliases) }, parameters: [], evidence: { name: this.local("evidence", type.evidence), type: type.evidence }, result: type.result, aborts: type.aborts, body: this.comput(node.body, { scope: frame(scope), dest: returned }) }, scope.typeParameters);
      }
      case "roll": { return { kind: "new", type: this.lowering.lower(node.type), value: this.value(node.value, scope), ...node.allocator !== undefined && { alloc: evidenceOf(node.allocator, scope, this.lowering.aliases) } };
      }
      case "unroll": { return { kind: "unroll", cell: this.value(node.value, scope) };
      }
      case "assertValue": { return numberLiteral(node) ?? this.asserted(node, scope);
      }
      default: { return node satisfies never;
      }
    }
  }

  // An assertion tells a String literal from a variant's tag, and a tuple that starts with one from a variant.
  private asserted(node: Extract<TypedValue, { readonly kind: "assertValue" }>, scope: Readonly<Scope>): Expr {
    const value = this.value(node.value, scope);
    const type = this.lowering.lower(node.type);
    if (value.kind === "tag" && type.kind === "builtin") { return { ...value, text: true }; }
    return value.kind === "record" && type.kind === "record" && type.items[0]?.kind !== "tag" ? { kind: "record", items: value.items } : value;
  }

  public comput(node: TypedComput, at: Readonly<At>): readonly Stmt[] {
    const stripped = strip(node);
    if (!isSimple(stripped)) {return dispatch<Controlled, Controlled["kind"], (at: At) => readonly Stmt[]>(stripped, this.controls)(at);}
    const { stmts, expr } = this.simple(stripped, at.scope);
    return [...stmts, ...finish(at.dest, expr)];
  }

  public bound(node: TypedComput, scope: Readonly<Scope>, prefix: string): Computed {
    const stripped = strip(node);
    if (isSimple(stripped)) {return this.simple(stripped, scope);}
    const type = this.lowering.lower(node.type);
    const name = this.local(prefix, type);
    return { stmts: [{ kind: "let", name, type }, ...this.comput(stripped, { scope, dest: { kind: "assign", name } })], expr: variable(name) };
  }

  public named(node: TypedComput, scope: Readonly<Scope>, prefix: string): Computed {
    const { stmts, expr } = this.bound(node, scope, prefix);
    if (expr.kind === "var") {return { stmts, expr };}
    const type = this.lowering.lower(node.type);
    const name = this.local(prefix, type);
    return { stmts: [...stmts, { kind: "let", name, type, value: expr }], expr: variable(name) };
  }

  private typeOf(name: string): Type {
    const type = this.locals.get(name);
    if (type === undefined) {throw new Error(`internal error: LIPIR variable ${name} has no type`);}
    return type;
  }

  private declaration(declaration: TypedFunctionDeclaration): void {
    const shape = signature(declaration, { ...noBindings, loops: new Map(), typeParameters: [] }, this);
    const body = functionBody(declaration, { scope: shape.scope, result: shape.result }, this);
    this.functions.push({ name: declaration.name, typeParameters: shape.scope.typeParameters, evidence: shape.evidence, parameters: shape.parameters, result: shape.result, aborts: declaration.aborts, body: [...shape.setup, ...body] });
  }

  // A global function used as a value is a thunk; forcing it yields the function.
  private globalValue(name: string): Expr {
    const declaration = this.globals.get(name);
    if (declaration === undefined) {throw new Error(`internal error: unbound name ${name}`);}
    const evidence = this.lowering.evidence([]);
    const known = this.globalThunks.get(name) ?? this.lift("global", { parameters: [], evidence: { name: this.local("evidence", evidence), type: evidence }, result: this.lowering.lower(valueType(declaration)), aborts: false, body: [{ kind: "return", value: { kind: "closure", code: name } }] }, []);
    this.globalThunks.set(name, known);
    return known;
  }

  private simple(node: Simple, scope: Readonly<Scope>): Computed {
    return dispatch<Simple, Simple["kind"], (scope: Readonly<Scope>) => Computed>(node, this.simples)(scope);
  }

  // A call passes the callee's evidence record, then its cap arguments that are parameters, then its values.
  private call(node: Extract<Simple, { readonly kind: "call" }>, scope: Readonly<Scope>): Computed {
    const capabilities = node.capabilityArguments.filter(({ parameter }) => parameter).map((argument) => capabilityOf(scope, argument.variable, this.lowering.aliases) ?? evidenceOf(argument.evidence, scope, this.lowering.aliases));
    const operands = [...capabilities, ...node.arguments.map((argument) => this.value(argument, scope))];
    const head = { typeArguments: node.typeArguments.map((type) => this.lowering.lower(type)), evidence: evidenceRecord(node.evidence, scope, this.lowering.aliases), arguments: operands, aborts: node.mayAbort, ...owing(node, scope) };
    if (node.callee.kind === "name" && this.globals.has(node.callee.name) && !scope.env.has(node.callee.name)) {return { stmts: [], expr: { kind: "call", callee: node.callee.name, ...head } };}
    const callee = node.callee.kind === "name" ? { stmts: [], expr: lookup(scope, node.callee.name) } : this.bound(node.callee, scope, "callee");
    return { stmts: callee.stmts, expr: { kind: "callRef", callee: callee.expr, ...head } };
  }
}

/**
 * Projects a checked LTIR program onto LIPIR.
 * @param {TypedProgram} program The checked program, after its self tail calls became joins.
 * @param {readonly TypeDeclaration[]} actuals What the target says its types are; one it does not say stays its own.
 * @returns {Program} The LIPIR program, with a function for each LTIR function under the same name.
 */
export const project = (program: TypedProgram, actuals: readonly TypeDeclaration[] = []): Program => {
  const lowered = lowerDeclarations(program, actuals);
  const declarations = program.declarations.filter((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration");
  const functions = new Projector(program, lowered).functionsOf(declarations);
  const exports = new Map(declarations.map(({ name }) => [name, name]));
  return { types: lowered.types, caps: lowered.caps, functions, exports };
};
