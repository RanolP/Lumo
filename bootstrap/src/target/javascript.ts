import type { Cases, EffectReference, Pattern } from "#src/syntax.ts";
import type { TypedBundleEntry, TypedComput, TypedFunctionDeclaration, TypedProgram, TypedValue } from "#src/typing/typed.ts";
import { capabilityNames, handlerCatch, operationCapabilities, patternCondition } from "#src/target/javascript-runtime.ts";
import type { AbortCatch } from "#src/target/javascript-runtime.ts";
import { dispatch } from "#src/syntax.ts";
import { monomorphise } from "#src/lowering/monomorphise.ts";

type Term = TypedValue | TypedComput;
type TermOf<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;
type Environment = Readonly<ReadonlyMap<string, string>>;
type TermEmitter = (scope: Scope) => string;

// A join point in tail position compiles to a labelled loop; a jump assigns the parameters and continues it.
interface LoopTarget { readonly label: string; readonly parameters: readonly string[] }
// Where a term is emitted: the JavaScript name of each visible name (`$capabilities` names the capabilities thunk), the loops a jump may continue, and the token of the handler an abort throws to.
interface Scope { readonly environment: Environment; readonly loops: Readonly<ReadonlyMap<string, LoopTarget>>; readonly abortToken?: string }
// Statements that bind names, and the environment in which those names are visible.
interface Bindings { readonly code: string; readonly environment: Environment }
// A function's JavaScript parameters: the capabilities thunk, its named capabilities, then its value parameters.
interface Signature { readonly parameters: readonly string[]; readonly environment: Environment }
interface WithParts extends AbortCatch { readonly setup: string; readonly scope: Scope }

class Emitter {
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
    assertValue: (node) => (scope) => this.expression(node.value, scope),
    assertComput: (node) => (scope) => this.expression(node.value, scope),
    force: (node) => (scope) => `(${this.expression(node.value, scope)})(${this.lookup(scope.environment, "$capabilities")})`,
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
    join: (node) => (scope) => this.join(node, scope),
    jump: (node) => (scope) => `${this.lookup(scope.environment, node.name)}(${node.arguments.map((argument) => this.expression(argument, scope)).join(", ")})`,
    with: (node) => (scope) => this.with(node, scope),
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
      const bound = this.letName(node, scope.environment);
      return `const ${bound.code} = ${this.expression(node.value, scope)}; ${this.tail(node.body, { ...scope, environment: bound.environment })}`;
    },
    match: (node) => (scope) => this.tailMatch(node, scope),
    assertComput: (node) => (scope) => this.tail(node.value, scope),
    join: (node) => (scope) => this.tailJoin(node, scope),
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

  public emit(program: TypedProgram): string {
    const functions = program.declarations.filter((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration");
    const named = functions.map((declaration): readonly [string, string] => [declaration.name, this.id("function")]);
    for (const [, emitted] of named) {this.globals.add(emitted);}
    const environment = new Map(named);
    const declarations = functions.map((declaration) => this.emitDeclaration(declaration, environment));
    const exports = functions.map((declaration) => `${this.lookup(environment, declaration.name)} as ${JSON.stringify(declaration.name)}`).join(", ");
    return [`// Generated by lumo-bootstrap.\n`, ...declarations, `export { ${exports} };\n`].join("\n");
  }

  private id(prefix: string): string {
    const id = this.nextId;
    this.nextId += 1;
    return `$ltir_${prefix}_${id}`;
  }

  private lookup(environment: Environment, name: string): string { return environment.get(name) ?? this.id("unbound"); }

  private expression(node: Term, scope: Scope): string { return dispatch(node, this.terms)(scope); }

  private signature(effects: readonly EffectReference[], parameters: readonly string[], outer: Environment): Signature {
    const capabilities = this.id("capabilities");
    const named = capabilityNames(effects).map((name): readonly [string, string] => [name, this.id("capability")]);
    const values = parameters.map((name): readonly [string, string] => [name, this.id("value")]);
    return { parameters: [capabilities, ...named.map(([, emitted]) => emitted), ...values.map(([, emitted]) => emitted)], environment: new Map([...outer, ["$capabilities", capabilities], ...named, ...values]) };
  }

  private emitDeclaration(declaration: TypedFunctionDeclaration, outer: Environment): string {
    const signature = this.signature(declaration.effects, declaration.parameters.map(({ name }) => name), outer);
    return `const ${this.lookup(outer, declaration.name)} = (${signature.parameters.join(", ")}) => ${this.expression(declaration.body, { environment: signature.environment, loops: new Map() })};\n`;
  }

  // A function or thunk body starts a new JavaScript function, so no enclosing loop is reachable from it.
  private thunk(node: TermOf<"thunk">, scope: Scope): string {
    const capabilities = this.id("capabilities");
    const environment = new Map([...scope.environment, ["$capabilities", capabilities]]);
    return `(${capabilities}) => ${this.expression(node.body, { ...scope, environment, loops: new Map() })}`;
  }

  private functionTerm(node: TermOf<"function">, scope: Scope): string {
    const signature = this.signature(node.effects, node.parameters.map(({ name }) => name), scope.environment);
    return `(${signature.parameters.join(", ")}) => ${this.expression(node.body, { ...scope, environment: signature.environment, loops: new Map() })}`;
  }

  // A let bound to `_` still evaluates its value, under a name nothing refers to.
  private letName(node: TermOf<"let">, environment: Environment): Bindings {
    const name = this.id(node.name === "_" ? "discard" : "value");
    return { code: name, environment: node.name === "_" ? environment : new Map([...environment, [node.name, name]]) };
  }

  private call(node: TermOf<"call">, scope: Scope): string {
    const callee = node.callee.kind === "name" ? this.lookup(scope.environment, node.callee.name) : this.expression(node.callee, scope);
    return `(${callee})(${[
      this.lookup(scope.environment, "$capabilities"),
      ...node.capabilityArguments.map(({ capability }) => this.lookup(scope.environment, capability)),
      ...node.arguments.map((argument) => this.expression(argument, scope)),
    ].join(", ")})`;
  }

  private perform(node: TermOf<"perform">, scope: Scope): string {
    const capabilities = this.lookup(scope.environment, "$capabilities");
    const capability = scope.environment.get(node.capability) ?? `((${capabilities}())[${JSON.stringify(node.slot ?? node.capability)}])`;
    const operands = [operationCapabilities(node.operationEffects, node.operationSlots, capabilities), ...node.arguments.map((argument) => this.expression(argument, scope))];
    return `((${capability})[${JSON.stringify(node.tag)}])(${operands.join(", ")})`;
  }

  private entries(entries: readonly TypedBundleEntry[], scope: Scope): string {
    return `Object.fromEntries([${entries.map((entry) => `[${JSON.stringify(entry.tag)}, ${this.expression(entry.value, scope)}]`).join(", ")}])`;
  }

  // A handler takes the token of the with installing it, so an abort in its clauses returns from that with.
  private handler(node: TermOf<"handler">, scope: Scope): string {
    const token = this.id("handler");
    const capabilities = this.id("capabilities");
    const entries = node.capabilities.map((implementation) => `[${JSON.stringify(implementation.slot)}, ${this.handlerEntries(implementation.entries, { ...scope, abortToken: token }, capabilities)}]`).join(", ");
    return `(${token}, ${capabilities}) => Object.fromEntries([${entries}])`;
  }

  // A clause runs with the capabilities the handler was installed under, overlaid by those of the performer.
  private handlerEntries(entries: readonly TypedBundleEntry[], scope: Scope, capabilities: string): string {
    return `Object.fromEntries([${entries.map((entry) => {
      const operation = this.id("operation");
      const performerCapabilities = this.id("capabilities");
      const clauseCapabilities = this.id("capabilities");
      const operands = this.id("arguments");
      return `[${JSON.stringify(entry.tag)}, ((${operation}) => (${performerCapabilities}, ...${operands}) => { const ${clauseCapabilities} = () => Object.assign(Object.create(null), ${capabilities}(), ${performerCapabilities}()); return ${operation}(${clauseCapabilities}, ...${operands}); })(${this.expression(entry.value, scope)})]`;
    }).join(", ")}])`;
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
  private snapshots(node: TermOf<"join">, parameters: readonly string[], outer: Environment): Bindings {
    const emitted = node.parameters.map(({ name }): readonly [string, string] => [name, this.id("value")]);
    return { code: emitted.map(([, snapshot], index) => `const ${snapshot} = ${parameters[index]};`).join(" "), environment: new Map([...outer, ...emitted]) };
  }

  private join(node: TermOf<"join">, scope: Scope): string {
    const joinName = this.id("join");
    const label = this.id("loop");
    const environment = new Map([...scope.environment, [node.name, joinName]]);
    const parameters = node.parameters.map(() => this.id("parameter"));
    const iteration = this.snapshots(node, parameters, environment);
    const loops = new Map([...scope.loops, [node.name, { label, parameters }]]);
    return `(() => { const ${joinName} = (${parameters.join(", ")}) => { ${label}: while (true) { ${iteration.code} ${this.tail(node.joinBody, { ...scope, environment: iteration.environment, loops })} } }; return ${this.expression(node.body, { ...scope, environment })}; })()`;
  }

  private tailJump(node: TermOf<"jump">, target: LoopTarget, scope: Scope): string {
    const temporary = node.arguments.map(() => this.id("argument"));
    const evaluations = node.arguments.map((argument, index) => `const ${temporary[index]} = ${this.expression(argument, scope)};`).join(" ");
    const assignments = target.parameters.map((parameter, index) => `${parameter} = ${temporary[index]};`).join(" ");
    return `${evaluations} ${assignments} continue ${target.label};`;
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

  private tailJoin(node: TermOf<"join">, scope: Scope): string {
    const label = this.id("loop");
    const entered = this.id("entered");
    const parameters = node.parameters.map(() => this.id("parameter"));
    const iteration = this.snapshots(node, parameters, scope.environment);
    const loops = new Map([...scope.loops, [node.name, { label, parameters }]]);
    const declarations = parameters.length === 0 ? "" : `let ${parameters.join(", ")}; `;
    return `${declarations}let ${entered} = false; ${label}: while (true) { if (!${entered}) { ${entered} = true; ${this.tail(node.body, { ...scope, loops })} } ${iteration.code} ${this.tail(node.joinBody, { ...scope, environment: iteration.environment, loops })} }`;
  }

  private capabilityBindings(node: TermOf<"with">, installed: string, outer: Environment): Bindings {
    const emitted = node.bindings.map((binding): readonly [string, string] => [binding.name, this.id("capability")]);
    return { code: emitted.map(([, capability], index) => `const ${capability} = ${installed}[${JSON.stringify(node.bindings[index].slot)}];`).join(" "), environment: new Map([...outer, ...emitted]) };
  }

  // The with installs its handler under a fresh token, and its body sees the outer capabilities overlaid by the installed ones.
  private withParts(node: TermOf<"with">, scope: Scope): WithParts {
    const [token, caught, handler, bundle, capabilities] = ["handler", "caught", "handler", "bundle", "capabilities"].map((prefix) => this.id(prefix));
    const outerCapabilities = this.lookup(scope.environment, "$capabilities");
    const installed = this.id("installed");
    const bindings = this.capabilityBindings(node, installed, new Map([...scope.environment, ["$capabilities", capabilities]]));
    const setup = `const ${token} = Symbol(); const ${handler} = ${this.expression(node.handler, scope)}; const ${installed} = ${handler}(${token}, ${outerCapabilities}); const ${bundle} = Object.assign(Object.create(null), ${outerCapabilities}(), ${installed}); const ${capabilities} = () => ${bundle}; ${bindings.code}`;
    return { setup, scope: { ...scope, environment: bindings.environment }, token, caught };
  }

  private with(node: TermOf<"with">, scope: Scope): string {
    const parts = this.withParts(node, scope);
    return `(() => { ${parts.setup} try { return ${this.expression(node.body, parts.scope)}; } ${handlerCatch(parts)} })()`;
  }

  private tailWith(node: TermOf<"with">, scope: Scope): string {
    const parts = this.withParts(node, scope);
    return `${parts.setup} try { ${this.tail(node.body, parts.scope)} } ${handlerCatch(parts)}`;
  }
}

export const emit = (program: TypedProgram): string => new Emitter().emit(monomorphise(program));
