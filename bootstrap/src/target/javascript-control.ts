import type { Expr, Pattern, Stmt, Type } from "#src/lipir/syntax.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import { local } from "#src/target/javascript-types.ts";

const nonExhaustive = 'throw new Error("non-exhaustive LTIR match");';

const condition = (pattern: Pattern, value: string, tag?: string): string => {
  switch (pattern.kind) {
    case "bind": { return "true"; }
    case "tag": { return `${value} === ${tag ?? JSON.stringify(pattern.value)}`; }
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
  readonly annotate: Annotation;
  readonly integerTag: (value: string, subject: Expr) => string | undefined;
}

const emitSwitch = (stmt: Extract<Stmt, { readonly kind: "switch" }>, body: Readonly<Body>): string => {
  const subject = stmt.value.kind === "var" ? local(stmt.value.name) : "$ltir_subject";
  const head = stmt.value.kind === "var" ? "" : `const ${subject} = ${body.expr(stmt.value)}; `;
  const cases = stmt.cases.map(({ pattern, body: branch }) => {
    const integer = pattern.kind === "tag" ? body.integerTag(pattern.value, stmt.value) : undefined;
    const test = pattern.kind === "tag" && integer === undefined ? `$ltir_tag(${subject}, ${JSON.stringify(pattern.value)})` : condition(pattern, subject, integer);
    return `if (${test}) { ${[...bindings(pattern, subject), body.stmts(branch)].join(" ")} }`;
  });
  return `{ ${head}${cases.join(" else ")} else { ${nonExhaustive} } }`;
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
