import type { Cases, Pattern } from "#src/syntax.ts";
import type { TypedBundleEntry, TypedComput, TypedFunctionDeclaration, TypedProgram, TypedValue, TypedWithHandler, TypedWithJoin } from "#src/typing/typed.ts";
import { clauseAdapter, clauseFunction, functionSignature, handlerCatch, integerEntry, integerLiteral, patternCondition, performedEvidence } from "#src/target/javascript-runtime.ts";
import { contextBody, contextLink, selfJump, siteOf } from "#src/target/javascript-context.ts";
import { handlersOf, joinsOf } from "#src/with-entries.ts";
import type { AbortCatch } from "#src/target/javascript-runtime.ts";
import type { Evidence } from "#src/effects/demand.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { defaultPointerWidth } from "#src/types/integers.ts";
import { dispatch } from "#src/syntax.ts";
import { handedKey } from "#src/effects/demand.ts";

type Term = TypedValue | TypedComput;
type TermOf<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;
type Environment = Readonly<ReadonlyMap<string, string>>;
type TermEmitter = (scope: Scope) => string;

// A block's joins compile to the cases of a labelled loop; a jump assigns the parameters, selects the case and continues the loop.
interface LoopTarget { readonly label: string; readonly parameters: readonly string[]; readonly select: string }
// Where a term is emitted: the JavaScript name of each visible name (`$capabilities` names the capabilities thunk), the loops a jump may continue, and the token of the handler an abort throws to.
interface Scope { readonly environment: Environment; readonly loops: Readonly<ReadonlyMap<string, LoopTarget>>; readonly abortToken?: string; readonly context?: Parameters<typeof contextLink>[0] }
// Statements that bind names, and the environment in which those names are visible.
interface Bindings { readonly code: string; readonly environment: Environment }
interface WithParts extends AbortCatch { readonly setup: string; readonly scope: Scope }

class Emitter {
  private readonly pointerWidth: PointerWidth;
  private nextId = 0;
  private readonly globals = new Set<string>();
  private readonly terms: Cases<Term, TermEmitter> = {
    name: (node) => (scope) => {
      const emitted = this.lookup(scope.environment, node.name);
      // A global function used as a value is a thunk; forcing it yields the function.
      return this.globals.has(emitted) ? `(() => ${emitted})` : emitted;
    },
    tag: (node) => () => JSON.stringify(node.value),
    tuple: (node) => (scope) => `[${node.items.map((item) => this.expression(item, scope)).join(", ")}]`,
    thunk: (node) => (scope) => this.thunk(node, scope),
    roll: (node) => (scope) => this.expression(node.value, scope),
    unroll: (node) => (scope) => this.expression(node.value, scope),
    dup: (node) => (scope) => this.expression(node.value, scope),
    drop: (node) => (scope) => this.expression(node.value, scope),
    return: (node) => (scope) => this.expression(node.value, scope),
    assertValue: (node) => (scope) => integerLiteral(node, this.pointerWidth) ?? this.expression(node.value, scope),
    assertComput: (node) => (scope) => this.expression(node.value, scope),
    force: (node) => (scope) => `(${this.expression(node.value, scope)})(${this.evidenceThunk(node.evidence, scope)})`,
    call: (node) => (scope) => this.call(node, scope),
    perform: (node) => (scope) => this.perform(node, scope),
    bundleAccess: (node) => (scope) => `(${this.expression(node.bundle, scope)})[${JSON.stringify(node.tag)}]`,
    bundle: (node) => (scope) => this.entries(node.entries, scope),
    handler: (node) => (scope) => this.handler(node, scope),
    function: (node) => (scope) => this.functionTerm(node, scope),
    let: (node) => (scope) => {
      const bound = this.letName(node, scope.environment);
      return `(() => { const ${bound.code} = ${this.expression(node.value, scope)}; return ${this.expression(node.body, { ...scope, environment: bound.environment })}; })()`;
    },
    match: (node) => (scope) => this.match(node, scope),
    jump: (node) => { throw new Error(`internal error: jump ${node.name} outside tail position`); },
    with: (node) => (scope) => `(() => { ${this.tailWith(node, scope)} })()`,
    abort: (node) => (scope) => {
      if (scope.abortToken === undefined) {throw new Error("internal error: checked abort has no handler token");}
      return `(() => { throw { $ltir: ${scope.abortToken}, value: ${this.expression(node.value, scope)} }; })()`;
    },
  };

  // Each kind in tail position: statements that end every path in a return or in a continue of an enclosing loop.
  private readonly tails: Cases<Term, TermEmitter> = {
    jump: (node) => (scope) => {
      const target = scope.loops.get(node.name);
      return target === undefined ? this.returned(node)(scope) : this.tailJump(node, target, scope);
    },
    let: (node) => (scope) => {
      const site = siteOf(node, scope.context);
      if (site !== undefined) {return "floated" in site ? this.tail(site.floated, scope) : `${contextLink(scope.context, { cell: this.id("cell"), built: this.expression(node.body, { ...scope, environment: new Map([...scope.environment, [node.name, "undefined"]]) }), site: site.site })} ${this.tail(selfJump(node, site.call), scope)}`;}
      const bound = this.letName(node, scope.environment);
      return `const ${bound.code} = ${this.expression(node.value, scope)}; ${this.tail(node.body, { ...scope, environment: bound.environment })}`;
    },
    match: (node) => (scope) => this.tailMatch(node, scope),
    assertComput: (node) => (scope) => this.tail(node.value, scope),
    with: (node) => (scope) => this.tailWith(node, scope),
    name: (node) => this.returned(node),
    tag: (node) => this.returned(node),
    tuple: (node) => this.returned(node),
    thunk: (node) => this.returned(node),
    roll: (node) => this.returned(node),
    unroll: (node) => this.returned(node),
    assertValue: (node) => this.returned(node),
    force: (node) => this.returned(node),
    return: (node) => this.returned(node),
    dup: (node) => this.returned(node),
    drop: (node) => this.returned(node),
    call: (node) => this.returned(node),
    bundleAccess: (node) => this.returned(node),
    bundle: (node) => this.returned(node),
    function: (node) => this.returned(node),
    perform: (node) => this.returned(node),
    handler: (node) => this.returned(node),
    abort: (node) => this.returned(node),
  };

  public constructor(pointerWidth: PointerWidth) {
    this.pointerWidth = pointerWidth;
  }
  public emit(program: TypedProgram): string {
    const functions = program.declarations.filter((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration");
    const named = functions.map((declaration): readonly [string, string] => [declaration.name, this.id("function")]);
    for (const [, emitted] of named) {this.globals.add(emitted);}
    const environment = new Map(named);
    const declarations = functions.map((declaration) => this.emitDeclaration(declaration, environment));
    const entry = this.id("entry");
    const setup = integerEntry(program, this.lookup(environment, "main"), { entry, pointerWidth: this.pointerWidth });
    const exports = functions.map((declaration) => `${declaration.name === "main" && setup !== "" ? entry : this.lookup(environment, declaration.name)} as ${JSON.stringify(declaration.name)}`).join(", ");
    return [`// Generated by lumo-bootstrap.\n`, ...declarations, setup, `export { ${exports} };\n`].join("\n");
  }
  private id(prefix: string): string {
    const id = this.nextId;
    this.nextId += 1;
    return `$ltir_${prefix}_${id}`;
  }

  private lookup(environment: Environment, name: string): string { return environment.get(name) ?? this.id("unbound"); }
  private expression(node: Term, scope: Scope): string { return dispatch(node, this.terms)(scope); }

  private emitDeclaration(declaration: TypedFunctionDeclaration, outer: Environment): string {
    const signature = functionSignature(declaration, outer, (prefix) => this.id(prefix));
    return `const ${this.lookup(outer, declaration.name)} = (${signature.parameters.join(", ")}) => { ${signature.setup} ${contextBody(declaration, (prefix) => this.id(prefix), (context) => this.expression(declaration.body, { environment: signature.environment, loops: new Map(), ...context && { context } }))} };\n`;
  }

  // A function or thunk body starts a new JavaScript function, so no enclosing loop is reachable from it.
  private thunk(node: TermOf<"thunk">, scope: Scope): string {
    // The thunk reads the bundle of the function that made it, so it takes no capabilities when forced.
    return `() => ${this.expression(node.body, { ...scope, loops: new Map() })}`;
  }

  private functionTerm(node: TermOf<"function">, scope: Scope): string {
    const signature = functionSignature(node, scope.environment, (prefix) => this.id(prefix));
    return `(${signature.parameters.join(", ")}) => { ${signature.setup} return ${this.expression(node.body, { ...scope, environment: signature.environment, loops: new Map() })}; }`;
  }

  // A let bound to `_` still evaluates its value, under a name nothing refers to.
  private letName(node: TermOf<"let">, environment: Environment): Bindings {
    const name = this.id(node.name === "_" ? "discard" : "value");
    return { code: name, environment: node.name === "_" ? environment : new Map([...environment, [node.name, name]]) };
  }

  private call(node: TermOf<"call">, scope: Scope): string {
    const callee = node.callee.kind === "name" ? this.lookup(scope.environment, node.callee.name) : this.expression(node.callee, scope);
    return `(${callee})(${[
      this.evidenceThunk(node.evidence, scope),
      ...node.capabilityArguments.filter(({ parameter }) => parameter).map(({ capability, evidence }) => scope.environment.get(capability) ?? this.evidence(evidence, scope)),
      ...node.arguments.map((argument) => this.expression(argument, scope)),
    ].join(", ")})`;
  }

  // Evidence is a handler instance: a with's local, or a bundle the enclosing function or thunk was called with, under the name its owner gave it.
  private evidence(id: string, scope: Scope): string {
    const key = handedKey(id);
    return key === undefined ? this.lookup(scope.environment, `evidence:${id}`) : scope.environment.get(key) ?? `((${this.lookup(scope.environment, "$capabilities")}())[${JSON.stringify(key)}])`;
  }

  // What a callee, a forced thunk or an operation is handed: its effects' evidence, by the names the callee uses.
  private evidenceThunk(evidence: readonly Evidence[], scope: Scope): string {
    return `() => ({${evidence.map(({ key, evidence: id }) => `${JSON.stringify(key)}: ${this.evidence(id, scope)}`).join(", ")}})`;
  }

  private perform(node: TermOf<"perform">, scope: Scope): string {
    const capability = scope.environment.get(node.capability) ?? this.evidence(performedEvidence(node), scope);
    const operands = [this.evidenceThunk(node.operationEvidence, scope), ...node.arguments.map((argument) => this.expression(argument, scope))];
    return `((${capability})[${JSON.stringify(node.tag)}])(${operands.join(", ")})`;
  }

  private entries(entries: readonly TypedBundleEntry[], scope: Scope): string {
    return `Object.fromEntries([${entries.map((entry) => `[${JSON.stringify(entry.tag)}, ${this.expression(entry.value, scope)}]`).join(", ")}])`;
  }

  // A handler takes the token of the with installing it, so an abort in its clauses returns from that with, and the evidence of its required effects, which its clauses draw on. It is an array of its capabilities' bundles, in the order its type lists them.
  private handler(node: TermOf<"handler">, scope: Scope): string {
    const token = this.id("handler");
    const required = this.id("required");
    const bundles = node.capabilities.map((implementation) => this.handlerEntries(implementation.entries, { ...scope, abortToken: token }, required));
    return `(${token}, ${required}) => [${bundles.join(", ")}]`;
  }

  // A clause runs on the evidence its operation's performer hands it and on the evidence its with resolved for it.
  private handlerEntries(entries: readonly TypedBundleEntry[], scope: Scope, required: string): string {
    return `Object.fromEntries([${entries.map((entry) => `[${JSON.stringify(entry.tag)}, ${clauseAdapter(entry, { required, clause: this.expression(clauseFunction(entry.value), scope), names: [this.id("operation"), this.id("capabilities"), this.id("arguments")] })}]`).join(", ")}])`;
  }

  private match(node: TermOf<"match">, scope: Scope): string {
    const value = this.id("match");
    const cases = node.cases.map((matchCase) => {
      const bindings = this.patternBindings(matchCase.pattern, value, scope.environment);
      return `if (${patternCondition(matchCase.pattern, value)}) { ${bindings.code} return ${this.expression(matchCase.body, { ...scope, environment: bindings.environment })}; }`;
    }).join(" ");
    return `(() => { const ${value} = ${this.expression(node.value, scope)}; ${cases} throw new Error("non-exhaustive LTIR match"); })()`;
  }

  // A capture binds a constant; a tag pattern binds nothing; a tuple pattern binds its items' names from the matching elements.
  private patternBindings(pattern: Pattern, value: string, outer: Environment): Bindings {
    if (pattern.kind === "capturePattern") {
      const name = this.id("value");
      return { code: `const ${name} = ${value};`, environment: new Map([...outer, [pattern.name, name]]) };
    }
    return pattern.kind === "tagPattern" ? { code: "", environment: outer } : this.tupleBindings(pattern.items, value, outer);
  }

  private tupleBindings(items: readonly Pattern[], value: string, outer: Environment): Bindings {
    const code: string[] = [];
    let environment = outer;
    for (const [index, item] of items.entries()) {
      const bound = this.patternBindings(item, `${value}[${index}]`, environment);
      if (bound.code !== "") {code.push(bound.code);}
      ({ environment } = bound);
    }
    return { code: code.join(" "), environment };
  }

  // Each iteration copies the parameters into constants, so a closure made in one iteration keeps that iteration's values.
  private snapshots(node: TypedWithJoin, parameters: readonly string[], outer: Environment): Bindings {
    const emitted = node.parameters.map(({ name }): readonly [string, string] => [name, this.id("value")]);
    return { code: emitted.map(([, snapshot], index) => `const ${snapshot} = ${parameters[index]};`).join(" "), environment: new Map([...outer, ...emitted]) };
  }

  private tailJump(node: TermOf<"jump">, target: LoopTarget, scope: Scope): string {
    const temporary = node.arguments.map(() => this.id("argument"));
    const evaluations = node.arguments.map((argument, index) => `const ${temporary[index]} = ${this.expression(argument, scope)};`).join(" ");
    const assignments = target.parameters.map((parameter, index) => `${parameter} = ${temporary[index]};`).join(" ");
    return `${evaluations} ${assignments} ${target.select} continue ${target.label};`;
  }

  private tailMatch(node: TermOf<"match">, scope: Scope): string {
    const value = this.id("match");
    const cases = node.cases.map((matchCase) => {
      const bindings = this.patternBindings(matchCase.pattern, value, scope.environment);
      return `if (${patternCondition(matchCase.pattern, value)}) { ${bindings.code} ${this.tail(matchCase.body, { ...scope, environment: bindings.environment })} }`;
    }).join(" ");
    return `const ${value} = ${this.expression(node.value, scope)}; ${cases} throw new Error("non-exhaustive LTIR match");`;
  }

  private tail(node: Term, scope: Scope): string { return dispatch(node, this.tails)(scope); }

  private returned(node: Term): TermEmitter { return (scope) => `return ${this.expression(node, scope)};`; }

  // Each installed instance is a local of the with's body, found by the evidence the checker resolved to it; a capability variable stands for one of them.
  private installedBindings(node: TypedWithHandler, installed: string, outer: Environment): Bindings {
    const locals = node.instances.map((id): readonly [string, string] => [`evidence:${id}`, this.id("installed")]);
    const named = node.bindings.map((binding): readonly [string, string] => [binding.name, this.lookup(new Map(locals), `evidence:${binding.evidence}`)]);
    return { code: locals.map(([, local], index) => `const ${local} = ${installed}[${index}];`).join(" "), environment: new Map([...outer, ...locals, ...named]) };
  }

  // Every handler of a block is local to the block's scope, so a handler's required evidence may refer to the block's earlier handlers without owning them. The block's handlers install in written order under one token, so an abort in any clause ends the whole block; each handler sees the caps of the ones before it.
  // The handler's required evidence is an array it keeps by reference, filled once every handler of the block is installed.
  private installOne(entry: TypedWithHandler, token: string, scope: Scope): { readonly setup: string; readonly scope: Scope; readonly required: string } {
    const [handler, installed, required] = ["handler", "installed", "required"].map((prefix) => this.id(prefix));
    const bindings = this.installedBindings(entry, installed, scope.environment);
    const setup = `const ${required} = []; const ${handler} = ${this.expression(entry.handler, scope)}; const ${installed} = ${handler}(${token}, ${required}); ${bindings.code}`;
    return { setup, scope: { ...scope, environment: bindings.environment }, required };
  }

  private fillRequired(filled: readonly { readonly entry: TypedWithHandler; readonly required: string }[], scope: Scope): string {
    return filled.map(({ entry, required }) => entry.required.map((id, index) => `${required}[${index}] = ${this.evidence(id, scope)};`).join(" ")).join(" ");
  }

  private withParts(node: TermOf<"with">, scope: Scope): WithParts {
    const [token, caught] = ["handler", "caught"].map((prefix) => this.id(prefix));
    let current = scope;
    const setups: string[] = [];
    const filled: { readonly entry: TypedWithHandler; readonly required: string }[] = [];
    for (const entry of handlersOf(node.entries)) {
      const one = this.installOne(entry, token, current);
      setups.push(one.setup);
      filled.push({ entry, required: one.required });
      current = one.scope;
    }
    return { setup: `${setups.join(" ")} ${this.fillRequired(filled, current)}`, scope: current, token, caught };
  }

  // The block's joins and body are the cases of one loop: a jump assigns the target's parameters, selects its case and continues the loop.
  private blockBody(node: TermOf<"with">, scope: Scope): string {
    const joins = joinsOf(node.entries);
    if (joins.length === 0) {return this.tail(node.body, scope);}
    const [label, selected] = ["loop", "selected"].map((prefix) => this.id(prefix));
    const targets = joins.map((join, index): LoopTarget => ({ label, parameters: join.parameters.map(() => this.id("parameter")), select: `${selected} = ${index + 1};` }));
    const loops = new Map([...scope.loops, ...joins.map((join, index): readonly [string, LoopTarget] => [join.name, targets[index]])]);
    const cases = joins.map((join, index) => {
      const iteration = this.snapshots(join, targets[index].parameters, scope.environment);
      return `case ${index + 1}: { ${iteration.code} ${this.tail(join.joinBody, { ...scope, environment: iteration.environment, loops })} }`;
    });
    const parameters = targets.flatMap((target) => target.parameters);
    return `let ${[selected, ...parameters].map((name, index) => index === 0 ? `${name} = 0` : name).join(", ")}; ${label}: while (true) { switch (${selected}) { case 0: { ${this.tail(node.body, { ...scope, loops })} } ${cases.join(" ")} default: throw new Error("internal error: unknown join"); } }`;
  }

  private tailWith(node: TermOf<"with">, scope: Scope): string {
    const parts = this.withParts(node, scope);
    return `const ${parts.token} = Symbol(); try { ${parts.setup} ${this.blockBody(node, parts.scope)} } ${handlerCatch(parts)}`;
  }
}

// The target fixes the width of usize and isize; LTIR leaves it open.
export const emit = (program: TypedProgram, options: { readonly pointerWidth?: PointerWidth } = {}): string => new Emitter(options.pointerWidth ?? defaultPointerWidth).emit(program);
