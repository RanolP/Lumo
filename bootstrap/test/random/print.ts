/* oxlint-disable eslint/max-statements, eslint/id-length, eslint/no-use-before-define, eslint/sort-imports, typescript/prefer-readonly-parameter-types -- a printer is a case for each tree, which holds trees */
// The generated trees as Lumo.
import { parameters, places } from "./language.ts";
import type { Arm, Expression, Fn, Pattern, Statement, Type } from "./language.ts";

const types: Readonly<Record<Type, string>> = { i32: "i32", i64: "i64", u8: "u8", Bool: "Bool", Pair: "(i32, i32)", E: "E", R: "R" };
const literal = (value: bigint | boolean): string => typeof value === "boolean" ? `Bool.${value}` : String(value);

const shaped = (tag: string, parts: readonly string[]): string => {
  if (tag === "Pair") { return `(${parts.join(", ")})`; }
  if (tag === "R") { return `R { from: ${parts[0]}, to: ${parts[1]} }`; }
  return parts.length === 0 ? `E.${tag}` : `E.${tag}(${parts.join(", ")})`;
};

const pattern = (found: Pattern): string => {
  switch (found.kind) {
    case "bind": { return found.name; }
    case "wildcard": { return "_"; }
    case "literal": { return literal(found.value); }
    case "made": { return shaped(found.tag, found.fields.map((field) => pattern(field))); }
    case "or": { return `(${found.alternatives.map((each) => pattern(each)).join(" | ")})`; }
    default: { const exhaustive: never = found; return exhaustive; }
  }
};

const arm = ({ pattern: found, guard, body }: Arm): string => `${pattern(found)}${guard === undefined ? "" : ` if ${expression(guard)}`} => ${expression(body)}`;

const made = ({ tag, fields, order }: Extract<Expression, { readonly kind: "made" }>): string => {
  const parts = fields.map((field) => expression(field));
  if (tag !== "R") { return shaped(tag, parts); }
  const names = ["from", "to"];
  return `(R { ${parts.map((part, index) => `${names[order[index]]}: ${part}`).join(", ")} })`;
};

const compound = (found: Extract<Expression, { readonly kind: "if" | "match" | "call" | "block" }>): string => {
  switch (found.kind) {
    case "if": { return `(if ${expression(found.condition)} { ${expression(found.then)} } else { ${expression(found.otherwise)} })`; }
    case "match": { return `(match ${expression(found.subject)} { ${found.arms.map((each) => arm(each)).join(", ")} })`; }
    case "call": { return `${found.callee}(${[...found.arguments.map((each) => expression(each)), ...found.muts.map((name) => `mut ${name}`)].join(", ")})`; }
    case "block": { return `{ ${body(found.statements, found.result)} }`; }
    default: { const exhaustive: never = found; return exhaustive; }
  }
};

const expression = (found: Expression): string => {
  switch (found.kind) {
    case "literal": { return literal(found.value); }
    case "name": { return found.name; }
    case "binary": { return `(${expression(found.left)} ${found.operator} ${expression(found.right)})`; }
    case "not": { return `!${expression(found.operand)}`; }
    case "made": { return made(found); }
    case "project": { return `${expression(found.of)}.${found.type === "Pair" ? found.index : ["from", "to"][found.index]}`; }
    case "die": { return "die()"; }
    case "perform": { return `Get.${found.operation}()`; }
    case "if": case "match": case "call": case "block": { return compound(found); }
    default: { const exhaustive: never = found; return exhaustive; }
  }
};

const statement = (found: Statement): string => {
  switch (found.kind) {
    case "let": { return `let ${found.name} = ${expression(found.value)};`; }
    case "assign": { return `${found.name}${found.field === undefined ? "" : `.${["from", "to"][found.field]}`} = ${expression(found.value)};`; }
    case "when": { return `if ${expression(found.condition)} { ${found.statements.map((each) => statement(each)).join(" ")} } else {};`; }
    case "stop": { return `if ${expression(found.condition)} { Stop.stop() } else { () };`; }
    case "require": { return `if ${expression(found.condition)} { () } else { die() };`; }
    case "get": { return `with Get { fn get(): i32 = ${expression(found.get)}; fn other(): i32 = ${expression(found.other)}; };`; }
    case "abort": { return `with Stop { fn! stop(): ! = abort ${expression(found.value)}; };`; }
    default: { const exhaustive: never = found; return exhaustive; }
  }
};

const body = (statements: readonly Statement[], result: Expression): string => [...statements.map((each) => statement(each)), expression(result)].join(" ");

const fn = ({ name, result, mutating, body: written }: Fn, ensures: string | undefined): string => {
  const taken = [...parameters.map((each) => `${each.name}: ${types[each.type]}`), ...mutating ? places.map((each) => `mut ${each.name}: ${types[each.type]}`) : []];
  return `fn ${name}(${taken.join(", ")}): ${types[result]}${ensures === undefined ? "" : `\n  ensures ${ensures}\n `} = ${expression(written)}`;
};

const prelude = "struct R { from: u8, to: u8 } where from <= to\nenum E { .a(i32), .b(Bool), .c }\ncap Get { fn get(): i32; fn other(): i32; }\ncap Stop { fn! stop(): !; }\nfn die(): ! = die()";

export { expression, fn, prelude };
