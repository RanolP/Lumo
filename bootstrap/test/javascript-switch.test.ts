import { JavaScriptLayout } from "#src/target/javascript-layout.ts";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { emitSwitch } from "#src/target/javascript-control.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

await test("a tag switch keeps case order and the old default without breaks after returns", () => {
  const program = toLtir(`
    type Choice = \`third\` | \`first\` | \`second\`
    fn classify(value: Choice): return String := value match {
      case \`third\` => return \`three\`,
      case \`first\` => return \`one\`,
      case \`second\` => return \`two\`,
    }
    fn main(): return String := classify(\`second\`)
  `, "ltir");
  assert.match(emit(program), /switch \(\$ltir_value_\d+\) \{ case "third": \{ return "three"; \} case "first": \{ return "one"; \} case "second": \{ return "two"; \} default: \{ throw new Error\("non-exhaustive LTIR match"\); \} \}/u);
});

await test("record-only arms switch on field zero and keep bindings inside the case", async () => {
  const program = toLtir(`
    type Choice = (\`a\`, String) | (\`b\`)
    fn classify(value: Choice): return String := value match {
      case (\`a\`, text) => return text,
      case (\`b\`) => return \`empty\`,
    }
    fn main(): return String := classify((\`a\`, \`payload\`))
  `, "ltir");
  const js = emit(program);
  assert.match(js, /switch \((?<subject>\$ltir_value_\d+)\[0\]\) \{ case "a": \{ const (?<binding>\$ltir_value_\d+) = \k<subject>\[1\]; return \k<binding>; \} case "b": \{ return "empty"; \}/u);
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(js)}`);
  assert.ok(module);
  assert.equal(module.main(() => []), "payload");
});

await test("bare tags and tagged records dispatch on the same conditional key", () => {
  const program = toLtir(`
    type Choice = (\`point\`, String) | \`third\` | \`first\` | \`second\`
    fn classify(value: Choice): return String := value match {
      case (\`point\`, text) => return text,
      case \`third\` => return \`three\`,
      case \`first\` => return \`one\`,
      case \`second\` => return \`two\`,
    }
    fn main(): return String := classify((\`point\`, \`record\`))
  `, "ltir");
  const js = emit(program);
  assert.match(js, /switch \(typeof (?<subject>\$ltir_value_\d+) === "string" \? \k<subject> : \k<subject>\[0\]\) \{ case "point": \{ const (?<binding>\$ltir_value_\d+) = \k<subject>\[1\]; return \k<binding>; \} case "third": \{ return "three"; \}/u);
});

await test("a trailing bind becomes default and binds the whole subject", async () => {
  const program = toLtir(`
    type Choice = (\`a\`, String) | (\`b\`)
    fn classify(value: Choice): return Choice := value match {
      case (\`a\`, text) => return (\`a\`, text),
      case other => return other,
    }
    fn main(): return Choice := classify((\`b\`))
  `, "ltir");
  const js = emit(program);
  assert.match(js, /switch \(typeof (?<subject>\$ltir_value_\d+) === "string" \? \k<subject> : \k<subject>\[0\]\) .*default: \{ const (?<binding>\$ltir_value_\d+) = \k<subject>; return \k<binding>; \}/u);
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(js)}`);
  assert.ok(module);
  assert.deepEqual(module.main(() => []), ["b"]);
});

await test("a nested record pattern keeps the field and arity checks in the if-chain", () => {
  const program = toLtir(`
    type Choice = (\`a\`) | (\`b\`, (\`inner\`, String)) | \`c\`
    fn classify(value: Choice): return String := value match {
      case (\`a\`) => return \`first\`,
      case (\`b\`, (\`inner\`, text)) => return text,
      case \`c\` => return \`last\`,
    }
    fn main(): return String := classify((\`b\`, (\`inner\`, \`payload\`)))
  `, "ltir");
  const js = emit(program);
  assert.match(js, /else if \(Array\.isArray\((?<subject>\$ltir_value_\d+)\).*\(Array\.isArray\(\k<subject>\[1\]\) && \$ltir_length\(\k<subject>\[1\], 2\).*=== "inner"/u);
  assert.match(js, /else if \(\$ltir_tag\(\$ltir_value_\d+, "c"\)\)/u);
  assert.doesNotMatch(js, /\bswitch \(/u);
});

await test("a duplicate literal on a bare tag and a record arm keeps the if-chain", () => {
  // The sum representation checker rejects this overlap before normal JS emission.
  const tag = { kind: "tag", value: "a" } as const;
  const js = emitSwitch({
    kind: "switch",
    value: { kind: "var", name: "s" },
    cases: [{ pattern: tag, body: [] }, { pattern: { kind: "record", items: [tag] }, body: [] }],
  }, {
    expr: () => "",
    stmts: () => "",
    type: () => "",
    typeOf: () => "",
    annotate: () => "",
    integerTag: (): undefined => {
      // The fixture has only string tags.
    },
    integer: () => "",
    shapeOf: () => ({ kind: "union", items: [tag, { kind: "record", items: [tag] }] }),
    layout: () => new JavaScriptLayout({ types: [], caps: [], functions: [], exports: new Map() }),
  });
  assert.match(js, /if \(\$ltir_tag\((?<subject>\$ltir_s), "a"\)\) \{ {2}\} else if \(Array\.isArray\(\k<subject>\) && \$ltir_length\(\k<subject>, 1\) && \(\k<subject>\[0\] === "a"\)\)/u);
  assert.doesNotMatch(js, /\bswitch \(/u);
});

await test("a case that assigns the match result breaks before the next case", async () => {
  const program = toLtir(`
    type Choice = \`third\` | \`first\` | \`second\`
    fn classify(value: Choice): return String :=
      let result = value match {
        case \`third\` => return { \`three\` : String },
        case \`first\` => return { \`one\` : String },
        case \`second\` => return { \`two\` : String },
      } in return result
    fn main(): return String := classify(\`third\`)
  `, "ltir");
  const js = emit(program);
  assert.match(js, /case "third": \{ \$ltir_value_\d+ = "three"; \} break; case "first":/u);
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(js)}`);
  assert.ok(module);
  assert.equal(module.main(() => []), "three");
});

await test("a tag chain longer than the runner's default limit becomes one switch", () => {
  const armCount = 32;
  const tags = Array.from({ length: armCount }, (_value, index) => `\`choice${index}\``);
  const arms = tags.map((tag) => `case ${tag} => return ${tag}`).join(", ");
  const program = toLtir(`
    type Choice = ${tags.join(" | ")}
    fn classify(value: Choice): return String := value match { ${arms} }
    fn main(): return String := classify(\`choice0\`)
  `, "ltir");
  const js = emit(program);
  assert.equal([...js.matchAll(/\bswitch \(/gu)].length, 1);
  assert.equal([...js.matchAll(/case "choice\d+":/gu)].length, armCount);
});
