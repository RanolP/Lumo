import { LtirSyntaxError } from "#src/parse/syntax-error.ts";
import assert from "node:assert/strict";
import { made } from "#src/syntax.ts";
import { parse } from "#src/parse.ts";
import { print } from "#src/print.ts";
import { test } from "node:test";

await test("parse follows the LTIR declaration and escaped-tag notation", () => {
  const program = parse("type T = ``a`b``\nfn main(x: T): return T := return x");
  assert.deepEqual(program.declarations.map((declaration) => declaration.kind), ["typeDeclaration", "functionDeclaration"]);
  const [declaration] = program.declarations;
  assert.equal(declaration.kind, "typeDeclaration");
  assert.equal(declaration.body.kind === "tag" && declaration.body.value, "a`b");
});

// Lumo strings reach LTIR as tags, so a tag may start or end with a backtick or a space.
await test("tags that start or end with a backtick or spaces print and parse back unchanged", () => {
  for (const value of ["ends`", "`", "`both`", "  spaced  ", " ` "]) {
    const printed = print({ declarations: [{ kind: "typeDeclaration", name: "T", parameters: [], body: made({ kind: "tag", value }), loc: { line: 1, column: 1 } }] });
    const [declaration] = parse(printed).declarations;
    assert.equal(declaration.kind === "typeDeclaration" && declaration.body.kind === "tag" && declaration.body.value, value, printed);
  }
  const [single] = parse("type T = ` a `").declarations;
  assert.equal(single.kind === "typeDeclaration" && single.body.kind === "tag" && single.body.value, " a ");
});

// A variant's tuple names its fields, so a target can show them as the declaration wrote them.
await test("a tuple element's field name prints and parses back", () => {
  const text = "type P = (`m#P.P`, `x`: i32, i32)\n";
  const program = parse(text);
  const [declaration] = program.declarations;
  assert.ok(declaration.kind === "typeDeclaration" && declaration.body.kind === "tuple");
  assert.deepEqual(declaration.body.labels, [undefined, "x", undefined]);
  assert.equal(print(program), text);
});

await test("parse errors include line and column", () => {
  assert.throws(() => parse("fn main(: return () := return ()"), /1:9:/u);
});

await test("LTIR parses de Bruijn level value names", () => {
  const program = parse("fn main(%0: String): return String := return %0");
  const [declaration] = program.declarations;
  assert.equal(declaration.kind === "functionDeclaration" && declaration.parameters[0]?.name, "%0");
});

await test("function declarations may omit empty type and effect sets", () => {
  const program = parse("fn main (): return () := return ()");
  const [declaration] = program.declarations;
  assert.equal(declaration.kind, "functionDeclaration");
  assert.deepEqual(declaration.typeParameters, []);
  assert.deepEqual(declaration.effects, []);
});

await test("thunk types parse omitted and explicit effect sets", () => {
  const program = parse("cap Fail { `fail`: fn (String) -> return String }\ntype Plain = thunk return `A`\ntype Failing = thunk {Fail} return `A`");
  const [, plain, failing] = program.declarations;
  assert.equal(plain.kind, "typeDeclaration");
  assert.ok(plain.body.kind === "thunk");
  assert.deepEqual(plain.body.effects, []);
  assert.equal(failing.kind, "typeDeclaration");
  assert.ok(failing.body.kind === "thunk");
  const [effect] = failing.body.effects;
  assert.equal(effect.capability, "Fail");
});

await test("handler expression cannot write a requirement or for clause", () => {
  assert.throws(() => parse("cap Exc { `raise`: fn (String) -> return String } fn main (): return String := with handler[String] {Exc} { Exc { `raise`: fn(e: String): return String := abort e } } in return `x`"));
  assert.throws(() => parse("cap Exc { `raise`: fn (String) -> return String } fn main (): return String := with handler[String] for Exc { Exc { `raise`: fn(e: String): return String := abort e } } in return `x`"));
});

await test("value in computation slot is rejected by the parser", () => {
  assert.throws(() => parse("fn main (): return () := let x = () in return x"), /1:34: expected a computation for the let value, found a value; write 'return <value>'/u);
});

await test("a backticked tag spelled like a keyword parses as a tag, not the keyword", () => {
  const program = parse("type T = `thunk`\nfn main(): return T := return `thunk`");
  const [alias, main] = program.declarations;
  assert.ok(alias.kind === "typeDeclaration" && alias.body.kind === "tag");
  assert.equal(alias.body.value, "thunk");
  assert.ok(main.kind === "functionDeclaration" && main.body.kind === "return");
  assert.deepEqual(main.body.value.kind === "tag" && main.body.value.value, "thunk");
});

await test("a kind annotation cut off by end of input is a syntax error at the end, not a RangeError", () => {
  const source = "type F = forall A: *";
  assert.throws(() => parse(source), (error: unknown) => error instanceof LtirSyntaxError && error.loc.line === 1 && error.loc.column === source.length + 1);
});

const exc = "cap Exc { `raise`: fn (String) -> return String } ";
const handlerText = "handler[String] { Exc { `raise`: fn(e: String): return String := abort e } }";

await test("a with block binds each handler's caps by name and scopes over its body", () => {
  const program = parse(`${exc}fn main (): return String := with { {exc: Exc} = ${handlerText} } in return \`x\``);
  const main = program.declarations.at(-1);
  assert.ok(main?.kind === "functionDeclaration" && main.body.kind === "with");
  const [entry] = main.body.entries;
  assert.ok(entry.kind === "handlerEntry");
  assert.deepEqual(entry.bindings.map(({ name, capability }) => [name, capability]), [["exc", "Exc"]]);
});

await test("a with block is one node holding its handler and join entries in written order", () => {
  const program = parse(`${exc}fn main (): return String := with { {exc: Exc} = ${handlerText}, j = join (s: String) := return s } in jump j(\`x\`)`);
  const main = program.declarations.at(-1);
  assert.ok(main?.kind === "functionDeclaration" && main.body.kind === "with");
  assert.deepEqual(main.body.entries.map((entry) => entry.kind), ["handlerEntry", "joinEntry"]);
  assert.equal(main.body.body.kind, "jump");
});

await test("the removed with forms and the standalone join are syntax errors", () => {
  assert.throws(() => parse(`${exc}fn main (): return String := with ${handlerText} in return \`x\``));
  assert.throws(() => parse(`${exc}fn main (): return String := with {exc: Exc} = ${handlerText} in return \`x\``));
  assert.throws(() => parse("fn main (): return `x` := join j(v: `x`) := return v in jump j(`x`)"));
});

await test("a type takes one capture list; a second at is a syntax error, not a silent overwrite", () => {
  assert.throws(() => parse("type T = A at {x} at {y}\n"), /1:19: expected the end of the type, found 'at'/u);
  assert.throws(() => parse("type T = thunk A at {x} at {y}\n"), /1:25: expected the end of the type, found 'at'/u);
});
