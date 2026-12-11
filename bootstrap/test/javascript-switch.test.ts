import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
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

await test("a record-pattern arm keeps the following tag arms in the same if-chain", () => {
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
  assert.match(js, /if \(Array\.isArray\(\$ltir_value_\d+\)/u);
  assert.match(js, /else if \(\$ltir_tag\(\$ltir_value_\d+, "third"\)\)/u);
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
