import type { Expr, Pattern, Stmt, SwitchCase, Type } from "#src/lipir/syntax.ts";
import { exprChildren, stmtParts } from "#src/lipir/names.ts";
import { language, printCost, printSimpleTs, switchRules } from "#src/target/javascript-switch-rules.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import type { AppliedId } from "#src/egraph/egraph.ts";
import { EGraph } from "#src/egraph/egraph.ts";
import type { SimpleTsNode } from "#src/target/simple-ts-ast.ts";
import { local } from "#src/target/javascript-types.ts";
import { run } from "#src/egraph/runner.ts";

const nonExhaustive = 'throw new Error("non-exhaustive LTIR match");';

// The JavaScript spelling of an integer of a type.
type Spell = (value: string, type: string) => string;

const condition = (pattern: Pattern, value: string, spell: Spell): string => {
  switch (pattern.kind) {
    case "bind": { return "true"; }
    case "tag": { return `${value} === ${JSON.stringify(pattern.value)}`; }
    case "int": { return `${value} === ${spell(pattern.value, pattern.type)}`; }
    case "record": { return `Array.isArray(${value}) && $ltir_length(${value}, ${pattern.items.length})${pattern.items.map((item, index) => ` && (${condition(item, `${value}[${index}]`, spell)})`).join("")}`; }
    default: { return pattern satisfies never; }
  }
};

const bindings = (pattern: Pattern, value: string): readonly string[] => {
  if (pattern.kind === "bind") { return [`const ${local(pattern.name)} = ${value};`]; }
  return pattern.kind === "record" ? pattern.items.flatMap((item, index) => bindings(item, `${value}[${index}]`)) : [];
};

interface Body {
  readonly expr: (expr: Expr) => string;
  readonly stmts: (stmts: readonly Stmt[]) => string;
  readonly type: (type: Type) => string;
  readonly typeOf: (expr: Expr) => string;
  readonly annotate: Annotation;
  readonly integerTag: (value: string, subject: Expr) => string | undefined;
  readonly integer: Spell;
}

// A catch also places its body's aborts: `within` runs the emission of its body, and `route` sends an abort outward.
interface CatchBody extends Body {
  readonly within: (frame: { readonly pending: string; readonly label: string }, emit: () => string) => string;
  readonly route: (abort: string) => string;
}

const terminates = (stmts: readonly Stmt[]): boolean => {
  const last = stmts.at(-1);
  // The emitted default throws if none of the cases match.
  if (last?.kind === "switch") { return last.cases.every(({ body }) => terminates(body)); }
  return last?.kind === "return" || last?.kind === "tailcall" || last?.kind === "break" || last?.kind === "continue" || last?.kind === "abort";
};

type Test = Extract<SimpleTsNode<never>, { readonly kind: "tagTest" | "raw" }>;
type Arm = SwitchCase & { readonly test: Test };
interface Key { readonly expression: string; readonly kind: "bare" | "record" | "mixed" }

const switchTest = (pattern: Pattern, subject: string, { integer, spell }: { readonly integer: string | undefined; readonly spell: Spell }): Test => {
  if (pattern.kind === "tag") {
    const literal = integer ?? JSON.stringify(pattern.value);
    const code = integer === undefined ? `$ltir_tag(${subject}, ${literal})` : `${subject} === ${literal}`;
    return { kind: "tagTest", subject, literal, code };
  }
  const code = condition(pattern, subject, spell);
  const first = pattern.kind === "record" ? pattern.items.at(0) : pattern;
  if ((first?.kind === "tag" || first?.kind === "int") && (pattern.kind !== "record" || pattern.items.slice(1).every((item) => item.kind === "bind"))) {
    const literal = first.kind === "tag" ? JSON.stringify(first.value) : spell(first.value, first.type);
    return { kind: "tagTest", subject, literal, code };
  }
  return { kind: "raw", code, terminates: false };
};

const duplicateRecordLiteral = (arms: readonly Arm[]): boolean => {
  const literals = arms.flatMap(({ test }) => test.kind === "tagTest" ? [test.literal] : []);
  const groups = Map.groupBy(literals, (literal) => literal);
  return arms.some(({ pattern, test }) => pattern.kind === "record" && test.kind === "tagTest" && (groups.get(test.literal)?.length ?? 0) > 1);
};

const switchKey = (arms: readonly Arm[], subject: string): Key | undefined => {
  const tested = arms.at(-1)?.pattern.kind === "bind" ? arms.slice(0, -1) : arms;
  if (tested.some(({ test }) => test.kind !== "tagTest")) { return undefined; }
  const records = tested.filter(({ pattern }) => pattern.kind === "record").length;
  if (records === 0) { return { expression: subject, kind: "bare" }; }
  if (duplicateRecordLiteral(tested)) { return undefined; }
  // The sumRepresentation check ensures a tag identifies one alternative and thus its arity.
  return records === arms.length
    ? { expression: `${subject}[0]`, kind: "record" }
    : { expression: `typeof ${subject} === "string" ? ${subject} : ${subject}[0]`, kind: "mixed" };
};

const keyAnnotation = (key: Key | undefined, type: string): string => {
  if (key === undefined || type === "") { return ""; }
  if (key.kind === "bare") { return ` as ${type}`; }
  return key.kind === "record" ? ` as ${type}[0]` : ` as Extract<${type}, string> | Exclude<${type}, string>[0]`;
};

type Raw = Extract<SimpleTsNode<never>, { readonly kind: "raw" }>;
interface SwitchSite { readonly subject: string; readonly key: Key | undefined; readonly body: Body; readonly subjectType: string }

const caseBindings = (pattern: Extract<Pattern, { readonly kind: "record" }>, literal: string, { subject, subjectType, body }: Readonly<SwitchSite>): readonly string[] => (
  pattern.items.flatMap((item, index) => {
    if (item.kind !== "bind") { return []; }
    const field = pattern.items[0].kind === "int" ? body.type(item.type) : `Extract<${subjectType}, { 0: ${literal} }>[${index}]`;
    // The declared type can contain a variant that TypeScript already excluded at this location.
    return [`const ${local(item.name)} = ${subject}[${index} as number] as (typeof ${subject})[number] | (${field}) as ${field};`];
  })
);

const armBody = ({ pattern, test, body: branch }: Readonly<Arm>, site: Readonly<SwitchSite>): Raw => {
  const { subject, subjectType, body } = site;
  const statement = body.stmts(branch);
  const code = `{ ${[...bindings(pattern, subject), statement].join(" ")} }`;
  const terminal = terminates(branch);
  if (subjectType === "" || pattern.kind !== "record" || test.kind !== "tagTest" || pattern.items.length === 1) {
    return { kind: "raw", code, terminates: terminal };
  }
  // Type-only casts should not change which dispatch the extractor chooses.
  const switchCode = { code: `{ ${[...caseBindings(pattern, test.literal, site), statement].join(" ")} }`, cost: Buffer.byteLength(code, "utf8") };
  return { kind: "raw", code, switchCode, terminates: terminal };
};

const switchDefault = (branch: Raw): Raw => ({
  ...branch,
  code: `if (true) ${branch.code} else { ${nonExhaustive} }`,
  switchCode: { code: branch.code },
});

const switchTree = (arms: readonly Arm[], graph: Readonly<EGraph<SimpleTsNode<AppliedId>>>, site: Readonly<SwitchSite>): AppliedId => {
  const { key } = site;
  const trailing = arms.at(-1);
  const hasDefault = key !== undefined && trailing?.pattern.kind === "bind";
  const cases = (hasDefault ? arms.slice(0, -1) : arms).map((arm) => {
    const test = arm.test.kind === "tagTest" && key !== undefined ? { ...arm.test, subject: key.expression } : arm.test;
    return { test: graph.add(test), consequent: graph.add(armBody(arm, site)) };
  });
  const fallback: Raw = hasDefault
    ? switchDefault(armBody(trailing, site))
    : { kind: "raw", code: `${cases.length === 0 ? " else " : ""}{ ${nonExhaustive} }`, terminates: true };
  let root = graph.add(fallback);
  for (const arm of cases.toReversed()) { root = graph.add({ kind: "if", ...arm, otherwise: root }); }
  return root;
};

const emitSwitch = (stmt: Extract<Stmt, { readonly kind: "switch" }>, body: Readonly<Body>): string => {
  const subject = stmt.value.kind === "var" ? local(stmt.value.name) : "$ltir_subject";
  const head = stmt.value.kind === "var" ? "" : `const ${subject} = ${body.expr(stmt.value)}; `;
  const arms = stmt.cases.map((arm) => {
    const { pattern } = arm;
    const integer = pattern.kind === "tag" ? body.integerTag(pattern.value, stmt.value) : undefined;
    return { ...arm, test: switchTest(pattern, subject, { integer, spell: body.integer }) };
  });
  const key = switchKey(arms, subject);
  const subjectType = key !== undefined && (key.kind !== "bare" || arms.at(-1)?.pattern.kind === "bind") ? body.annotate(() => body.typeOf(stmt.value)) : "";
  const graph = new EGraph(language);
  const root = switchTree(arms, graph, { subject, key, body, subjectType });
  // Each rewrite round can extend the switch by one arm, starting at the last case.
  if (key !== undefined) {
    run(graph, switchRules, { iterationLimit: arms.length + 1 });
  }
  return `{ ${head}${printSimpleTs(graph.extract(root, printCost), keyAnnotation(key, subjectType))} }`;
};

type Call = Extract<Expr, { readonly kind: "call" | "callRef" }>;
interface Frame { readonly pending: string; readonly label: string }
interface Hoisting { readonly code: string; readonly calls: readonly Call[] }
interface Hooks { readonly conversion: (call: Call) => string | undefined; readonly code: (call: Call) => string; readonly cast: () => string }

// Where aborts go. An abort is a value a call returns, so it leaves the expression that made the call: such a call is
// Hoisted into a temporary before its statement and checked there, and the abort goes to the innermost catch around the
// Statement or out of the function.
class AbortFlow {
  // A call already run before the statement that holds it, and the temporary that holds its result.
  public readonly hoisted = new Map<Expr, string>();
  // Whether any call was checked, so the runtime that checks it is emitted.
  public checks = false;
  private readonly hooks: Hooks;
  private readonly catches: Frame[] = [];
  private count = 0;

  public constructor(hooks: Hooks) {
    this.hooks = hooks;
  }

  // The catch's body is emitted with its frame innermost, so an abort in it stores itself in the frame and leaves its label.
  public within(frame: Frame, emit: () => string): string {
    this.catches.push(frame);
    try { return emit(); } finally { this.catches.pop(); }
  }

  public route(abort: string): string {
    const frame = this.catches.at(-1);
    return frame === undefined ? `return ${abort}${this.hooks.cast()};` : `{ ${frame.pending} = ${abort}; break ${frame.label}; }`;
  }

  // An aborting call inside an expression runs, and its abort leaves, before the rest of the expression: the calls up to
  // The last aborting one go to temporaries first, in the order they run, and each aborting one is checked there.
  public hoist(stmt: Stmt): Hoisting {
    if (stmt.kind === "dup" || stmt.kind === "drop" || stmt.kind === "dropReuse") { return { code: "", calls: [] }; }
    const found = stmtParts(stmt).exprs.flatMap((expr) => this.calls(expr));
    const root = stmt.kind === "return" || stmt.kind === "tailcall" ? stmt.value : undefined;
    const calls = found.filter((call) => !(call === root && this.hands(call)));
    const hoisted = calls.slice(0, calls.findLastIndex((call) => call.aborts) + 1);
    const code = hoisted.map((call) => this.run(call));
    return { code: code.join(" "), calls: hoisted };
  }

  public release(calls: readonly Call[]): void {
    for (const call of calls) { this.hoisted.delete(call); }
  }

  // A return or tail call hands an abort to its caller, unless a catch of this function takes it or a conversion reads it.
  private hands(call: Call): boolean {
    return this.catches.length === 0 && this.hooks.conversion(call) === undefined;
  }

  private run(call: Call): string {
    const name = `$ltir_hoist_${this.count}`;
    this.count += 1;
    this.hoisted.set(call, name);
    this.checks ||= call.aborts;
    const check = call.aborts ? ` if ($ltir_aborted(${name})) { ${this.route(name)} }` : "";
    return `const ${name} = ${this.hooks.code(call)};${check}`;
  }

  // The calls an expression makes, in the order they run. A call's evidence is a thunk its callee forces, so a call in it
  // Is not part of this expression's run.
  private calls(expr: Expr): readonly Call[] {
    if (expr.kind !== "call" && expr.kind !== "callRef") { return exprChildren(expr).flatMap((child) => this.calls(child)); }
    return [...expr.kind === "callRef" ? this.calls(expr.callee) : [], ...expr.arguments.flatMap((argument) => this.calls(argument)), expr];
  }
}

// The body is a labeled block: an abort in it stores itself and leaves by the label, and the tests of its boundary follow.
// An abort to another boundary goes on outward as it would from the catch's own place.
const emitCatch = (stmt: Readonly<Extract<Stmt, { readonly kind: "catch" }>>, body: Readonly<CatchBody>): string => {
  const [boundary, caught] = [local(stmt.boundary), local(stmt.caught)];
  const frame = { pending: `${caught}_abort`, label: `${caught}_body` };
  const argument = body.annotate(() => `<${body.type(stmt.type)}>`);
  const declared = `${body.annotate(() => ": $ltir_Abort | undefined")} = undefined${body.annotate(() => " as $ltir_Abort | undefined")}`;
  const inner = body.within(frame, () => body.stmts(stmt.body));
  return `{ const ${boundary} = Symbol(); let ${frame.pending}${declared}; ${frame.label}: { ${inner} } if (${frame.pending} !== undefined) { if (${frame.pending}[1] !== ${boundary}) { ${body.route(frame.pending)} } const ${caught} = $ltir_caught${argument}(${frame.pending}[2]); ${body.stmts(stmt.handler)} } }`;
};

const callsAborting = (expr: Expr): boolean => (expr.kind === "call" || expr.kind === "callRef") && expr.aborts || exprChildren(expr).some((child) => callsAborting(child));

// Whether a body may return an abort: it makes a call that aborts outside any catch body. A function that is not typed to
// Abort can still do so when it calls a cap that never does, and its export hands the host a throw all the same.
const returnsAbort = (stmts: readonly Stmt[]): boolean => stmts.some((stmt) => {
  const { exprs, blocks } = stmtParts(stmt);
  return exprs.some((expr) => callsAborting(expr)) || (stmt.kind === "catch" ? [stmt.handler] : blocks).some((block) => returnsAbort(block));
});

// An abort is the array [$ltir_abort, boundary, value], and $ltir_abort is a constant no value of a program can be.
const abortRuntime = (annotate: Annotation, escapes: boolean): string => `const $ltir_abort = Symbol();
${annotate(() => "type $ltir_Abort = readonly [typeof $ltir_abort, symbol, unknown];\n")}const $ltir_aborted = (result${annotate(() => ": unknown")})${annotate(() => ": result is $ltir_Abort")} => Array.isArray(result) && result[0] === $ltir_abort;
${escapes ? `const $ltir_escape = ${annotate(() => "<Value,>")}(result${annotate(() => ": Value | $ltir_Abort")})${annotate(() => ": Value")} => { if ($ltir_aborted(result)) { throw { $ltir: result[1], value: result[2] }; } return result${annotate(() => " as Value")}; };\n` : ""}`;

// A fresh Symbol per catch pins the type of that boundary's abort value.
const catchRuntime = (annotate: Annotation): string => `const $ltir_caught = ${annotate(() => "<Value,>")}(value${annotate(() => ": unknown")})${annotate(() => ": Value")} => value${annotate(() => " as Value")};
`;

const matchRuntime = (annotate: Annotation): string => `const $ltir_tag = ${annotate(() => "<Tag extends string>")}(value${annotate(() => ": unknown")}, tag${annotate(() => ": Tag")})${annotate(() => ": value is Tag")} => value === tag;
const $ltir_length = ${annotate(() => "<Length extends number>")}(value${annotate(() => ": { readonly length: number }")}, length${annotate(() => ": Length")})${annotate(() => ": value is { readonly length: Length }")} => value.length === length;
`;

const emptyRuntime = (annotate: Annotation): string => `// A cell containing a hole is never read before fill writes the slot.
const $ltir_empty = ${annotate(() => "<Value,>")}()${annotate(() => ": Value")} => undefined${annotate(() => " as Value")};
`;

export type { Frame };
export { AbortFlow, abortRuntime, returnsAbort, catchRuntime, emitCatch, emitSwitch, emptyRuntime, matchRuntime };

export type { Call };
