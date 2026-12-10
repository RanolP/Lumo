import type { At, Computed, Controlled, Projection, Scope, Simple } from "#src/lipir/projection.ts";
import type { Cases, Comput } from "#src/syntax.ts";
import type { Expr, LipirFunction, Program, Stmt } from "#src/lipir/syntax.ts";
import type { TypedComput, TypedFunctionDeclaration, TypedProgram, TypedValue } from "#src/typing/typed.ts";
import { empty, evidenceOf, evidenceRecord, finish, integerLiteral, isSimple, lookup, operationArities, returned, strip, unit, variable } from "#src/lipir/projection.ts";
import { handlerExpr, withStmts } from "#src/lipir/effects.ts";
import { jumpStmts, letStmts, matchStmts } from "#src/lipir/control.ts";
import type { ContextSite } from "#src/lowering/tail-loops.ts";
import { check } from "#src/lipir/check.ts";
import { contextSites } from "#src/lowering/tail-loops.ts";
import { describeCapability } from "#src/types/describe.ts";
import { dispatch } from "#src/syntax.ts";
import { freeVariables } from "#src/lipir/names.ts";

// The projection LTIR → LIPIR (lipir.typ 투영). Every function and thunk becomes a top-level function that takes its
// Environment, an evidence record and its parameters; a with becomes a catch around the handlers it installs and a loop
// Over its joins; a self call under a constructor fills the hole the previous round left.

type Shape = Readonly<Pick<TypedFunctionDeclaration, "effects" | "parameters" | "evidenceKeys">>;
interface Signature { readonly evidence: string; readonly parameters: readonly string[]; readonly setup: readonly Stmt[]; readonly scope: Scope }

// A function or thunk body starts a new frame: no join of its maker is reachable from it, but an abort in it still leaves
// The boundary its maker's handler was installed under.
const frame = (scope: Readonly<Scope>): Scope => ({ env: scope.env, loops: new Map(), ...scope.boundary && { boundary: scope.boundary } });

class Projector implements Projection {
  private next = 0;
  private readonly functions: LipirFunction[] = [];
  private readonly globals: ReadonlySet<string>;
  private readonly globalThunks = new Map<string, Expr>();
  private readonly arities: ReadonlyMap<string, ReadonlyMap<string, number>>;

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
    force: (node) => (scope) => ({ stmts: [], expr: { kind: "callRef", callee: this.value(node.value, scope), evidence: evidenceRecord(node.evidence, scope), arguments: [], aborts: node.mayAbort } }),
    return: (node) => (scope) => ({ stmts: [], expr: this.value(node.value, scope) }),
    dup: (node) => (scope) => {
      const value = this.value(node.value, scope);
      return { stmts: [{ kind: "dup", value }], expr: value };
    },
    drop: (node) => (scope) => ({ stmts: [{ kind: "drop", value: this.value(node.value, scope) }], expr: unit }),
    call: (node) => (scope) => this.call(node, scope),
    perform: (node) => (scope) => {
      const capability = scope.env.get(node.capability) ?? (node.evidence === undefined ? undefined : evidenceOf(node.evidence, scope));
      if (capability === undefined) {throw new Error("internal error: a perform without a capability variable has no evidence");}
      return { stmts: [], expr: { kind: "callRef", callee: { kind: "slot", record: capability, key: node.tag }, evidence: evidenceRecord(node.operationEvidence, scope), arguments: node.arguments.map((argument) => this.value(argument, scope)), aborts: node.mayAbort } };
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
      const signature = this.signature(node, frame(scope));
      return { stmts: [], expr: this.lift("function", { evidence: signature.evidence, parameters: signature.parameters, body: [...signature.setup, ...this.comput(node.body, { scope: signature.scope, dest: returned })] }) };
    },
  };

  public constructor(program: TypedProgram) {
    this.globals = new Set(program.declarations.flatMap((declaration) => declaration.kind === "functionDeclaration" ? [declaration.name] : []));
    this.arities = operationArities(program);
  }

  public program(program: TypedProgram): Program {
    const declarations = program.declarations.filter((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration");
    for (const declaration of declarations) {this.declaration(declaration);}
    return { functions: this.functions, exports: new Map(declarations.map(({ name }) => [name, name])) };
  }

  public fresh(prefix: string): string {
    const id = this.next;
    this.next += 1;
    return `${prefix}_${id}`;
  }

  public arity(capability: string, tag: string): number {
    const arity = this.arities.get(capability)?.get(tag);
    if (arity === undefined) {throw new Error(`internal error: no operation ${capability}.${tag}`);}
    return arity;
  }

  public lift(prefix: string, shape: Readonly<Pick<LipirFunction, "parameters" | "evidence" | "body">>): Expr {
    const name = `%${this.fresh(prefix)}`;
    const environment = freeVariables(shape.body, [shape.evidence, ...shape.parameters]);
    const closes = environment.length === 0 ? {} : { environment };
    this.functions.push({ name, ...closes, ...shape });
    return { kind: "closure", code: name, ...environment.length === 0 ? {} : { environment: environment.map((item) => variable(item)) } };
  }

  public value(node: TypedValue, scope: Readonly<Scope>): Expr {
    switch (node.kind) {
      case "name": { return scope.env.get(node.name) ?? this.globalValue(node.name);
      }
      case "tag": { return { kind: "tag", value: node.value };
      }
      case "tuple": { return { kind: "record", items: node.items.map((item) => this.value(item, scope)) };
      }
      // A thunk reads the evidence of the function that made it, so it ignores the record it is forced with.
      case "thunk": { return this.lift("thunk", { parameters: [], evidence: this.fresh("evidence"), body: this.comput(node.body, { scope: frame(scope), dest: returned }) });
      }
      case "roll": { return { kind: "new", value: this.value(node.value, scope) };
      }
      case "unroll": { return { kind: "load", cell: this.value(node.value, scope) };
      }
      case "assertValue": { return integerLiteral(node) ?? this.value(node.value, scope);
      }
      default: { return node satisfies never;
      }
    }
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
    const name = this.fresh(prefix);
    return { stmts: [{ kind: "let", name }, ...this.comput(stripped, { scope, dest: { kind: "assign", name } })], expr: variable(name) };
  }

  public named(node: TypedComput, scope: Readonly<Scope>, prefix: string): Computed {
    const { stmts, expr } = this.bound(node, scope, prefix);
    if (expr.kind === "var") {return { stmts, expr };}
    const name = this.fresh(prefix);
    return { stmts: [...stmts, { kind: "let", name, value: expr }], expr: variable(name) };
  }

  private declaration(declaration: TypedFunctionDeclaration): void {
    const signature = this.signature(declaration, { env: new Map(), loops: new Map() });
    const sites = contextSites(declaration.body, declaration);
    const body = sites.size === 0 ? this.comput(declaration.body, { scope: signature.scope, dest: returned }) : this.filled(declaration.body, { scope: signature.scope, sites });
    this.functions.push({ name: declaration.name, evidence: signature.evidence, parameters: signature.parameters, body: [...signature.setup, ...body] });
  }

  // The parameters of a function or function term: its named effects, then its values. Its evidence record holds the
  // Unnamed effects, which the body reads by key and by the cap's written form, and `$capabilities` names the record.
  private signature(shape: Shape, outer: Readonly<Scope>): Signature {
    const evidence = this.fresh("evidence");
    const named = shape.effects.flatMap((effect) => effect.name === undefined ? [] : [[effect.name, this.fresh("capability")] as const]);
    const parameters = [...named, ...shape.parameters.map(({ name }) => [name, this.fresh("value")] as const)];
    const unnamed = shape.effects.filter((effect) => effect.name === undefined);
    const received = shape.evidenceKeys.map((key, index) => {
      const effect = unnamed.at(index);
      if (effect === undefined) {throw new Error("internal error: requirement evidence has no effect");}
      return { key, written: describeCapability(effect), name: this.fresh("evidence") } as const;
    });
    const env = new Map([...outer.env, ["$capabilities", variable(evidence)], ...received.flatMap(({ key, written, name }) => [[key, variable(name)], [written, variable(name)]] as const), ...parameters.map(([from, to]) => [from, variable(to)] as const)]);
    const setup = received.map(({ key, name }): Stmt => ({ kind: "let", name, value: { kind: "slot", record: variable(evidence), key } }));
    return { evidence, parameters: parameters.map(([, name]) => name), setup, scope: { ...outer, env } };
  }

  // A body whose self calls under constructors loop: a cell holds the result's first hole, each site fills the current
  // Hole with the cell it builds, and the value the last round computes fills the last hole.
  private filled(body: TypedComput, { scope, sites }: { readonly scope: Scope; readonly sites: Readonly<ReadonlyMap<Comput, ContextSite>> }): readonly Stmt[] {
    const [start, hole, result] = [this.fresh("start"), this.fresh("hole"), this.fresh("result")];
    return [
      { kind: "let", name: start, value: { kind: "new", value: { kind: "record", items: [empty] } } },
      { kind: "let", name: hole, value: { kind: "hole", cell: variable(start), index: 0 } },
      { kind: "let", name: result },
      ...this.comput(body, { scope: { ...scope, context: { sites, hole } }, dest: { kind: "assign", name: result } }),
      { kind: "fill", hole: variable(hole), value: variable(result) },
      { kind: "return", value: { kind: "field", record: { kind: "load", cell: variable(start) }, index: 0 } },
    ];
  }

  // A global function used as a value is a thunk; forcing it yields the function.
  private globalValue(name: string): Expr {
    if (!this.globals.has(name)) {throw new Error(`internal error: unbound name ${name}`);}
    const known = this.globalThunks.get(name) ?? this.lift("global", { parameters: [], evidence: this.fresh("evidence"), body: [{ kind: "return", value: { kind: "closure", code: name } }] });
    this.globalThunks.set(name, known);
    return known;
  }

  private simple(node: Simple, scope: Readonly<Scope>): Computed {
    return dispatch<Simple, Simple["kind"], (scope: Readonly<Scope>) => Computed>(node, this.simples)(scope);
  }

  // A call passes the callee's evidence record, then its cap arguments that are parameters, then its values.
  private call(node: Extract<Simple, { readonly kind: "call" }>, scope: Readonly<Scope>): Computed {
    const capabilities = node.capabilityArguments.filter(({ parameter }) => parameter).map(({ capability, evidence }) => scope.env.get(capability) ?? evidenceOf(evidence, scope));
    const operands = [...capabilities, ...node.arguments.map((argument) => this.value(argument, scope))];
    const evidence = evidenceRecord(node.evidence, scope);
    if (node.callee.kind === "name" && this.globals.has(node.callee.name) && !scope.env.has(node.callee.name)) {return { stmts: [], expr: { kind: "call", callee: node.callee.name, evidence, arguments: operands, aborts: node.mayAbort } };}
    const callee = node.callee.kind === "name" ? { stmts: [], expr: lookup(scope, node.callee.name) } : this.bound(node.callee, scope, "callee");
    return { stmts: callee.stmts, expr: { kind: "callRef", callee: callee.expr, evidence, arguments: operands, aborts: node.mayAbort } };
  }
}

/**
 * Projects a checked LTIR program onto LIPIR and checks the result.
 * @param {TypedProgram} program The checked program, after its self tail calls became joins.
 * @returns {Program} The LIPIR program, with a function for each LTIR function under the same name.
 */
export const project = (program: TypedProgram): Program => check(new Projector(program).program(program));
