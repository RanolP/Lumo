import type { Expr, Pattern, Stmt, SwitchCase, Type } from "#src/lipir/syntax.ts";
import { language, printCost, printSimpleTs, switchRules } from "#src/target/javascript-switch-rules.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import type { AppliedId } from "#src/egraph/egraph.ts";
import { EGraph } from "#src/egraph/egraph.ts";
import type { SimpleTsNode } from "#src/target/simple-ts-ast.ts";
import { local } from "#src/target/javascript-types.ts";
import { run } from "#src/egraph/runner.ts";

const nonExhaustive = 'throw new Error("non-exhaustive LTIR match");';

const condition = (pattern: Pattern, value: string): string => {
  switch (pattern.kind) {
    case "bind": { return "true"; }
    case "tag": { return `${value} === ${JSON.stringify(pattern.value)}`; }
    case "int": { return `${value} === ${pattern.value}`; }
    case "record": { return `Array.isArray(${value}) && $ltir_length(${value}, ${pattern.items.length})${pattern.items.map((item, index) => ` && (${condition(item, `${value}[${index}]`)})`).join("")}`; }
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

const switchTest = (pattern: Pattern, subject: string, integer: string | undefined): Test => {
  if (pattern.kind === "tag") {
    const literal = integer ?? JSON.stringify(pattern.value);
    const code = integer === undefined ? `$ltir_tag(${subject}, ${literal})` : `${subject} === ${literal}`;
    return { kind: "tagTest", subject, literal, code };
  }
  const code = condition(pattern, subject);
  const first = pattern.kind === "record" ? pattern.items.at(0) : pattern;
  if ((first?.kind === "tag" || first?.kind === "int") && (pattern.kind !== "record" || pattern.items.slice(1).every((item) => item.kind === "bind"))) {
    const literal = first.kind === "tag" ? JSON.stringify(first.value) : String(first.value);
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
    return { ...arm, test: switchTest(pattern, subject, integer) };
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

const emitCatch = (stmt: Extract<Stmt, { readonly kind: "catch" }>, body: Readonly<Body>): string => {
  const [boundary, thrown] = [local(stmt.boundary), `${local(stmt.caught)}_thrown`];
  const argument = body.annotate(() => `<${body.type(stmt.type)}>`);
  return `{ const ${boundary} = Symbol(); try { ${body.stmts(stmt.body)} } catch (${thrown}) { if (!$ltir_aborted(${thrown}, ${boundary})) { throw ${thrown}; } const ${local(stmt.caught)} = $ltir_caught${argument}(${thrown}.value); ${body.stmts(stmt.handler)} } }`;
};

const catchRuntime = (annotate: Annotation): string => `const $ltir_aborted = (thrown${annotate(() => ": unknown")}, boundary${annotate(() => ": symbol")})${annotate(() => ": thrown is { value: unknown }")} => typeof thrown === "object" && thrown !== null && "$ltir" in thrown && thrown.$ltir === boundary && "value" in thrown;
// A fresh Symbol per catch pins the type of that boundary's abort value.
const $ltir_caught = ${annotate(() => "<Value,>")}(value${annotate(() => ": unknown")})${annotate(() => ": Value")} => value${annotate(() => " as Value")};
`;

const matchRuntime = (annotate: Annotation): string => `const $ltir_tag = ${annotate(() => "<Tag extends string>")}(value${annotate(() => ": unknown")}, tag${annotate(() => ": Tag")})${annotate(() => ": value is Tag")} => value === tag;
const $ltir_length = ${annotate(() => "<Length extends number>")}(value${annotate(() => ": { readonly length: number }")}, length${annotate(() => ": Length")})${annotate(() => ": value is { readonly length: Length }")} => value.length === length;
`;

const emptyRuntime = (annotate: Annotation): string => `// A cell containing a hole is never read before fill writes the slot.
const $ltir_empty = ${annotate(() => "<Value,>")}()${annotate(() => ": Value")} => undefined${annotate(() => " as Value")};
`;

export { catchRuntime, emitCatch, emitSwitch, emptyRuntime, matchRuntime };
