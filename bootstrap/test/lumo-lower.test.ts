import type { Program } from "#src/syntax.ts";
import assert from "node:assert/strict";
import { checkLmir } from "#src/typing/program.ts";
import { elaborate } from "#src/lumo/typing/elaborate.ts";
import { lowerModule } from "#src/lumo/lowering/declarations.ts";
import { parse } from "#src/lumo/parse.ts";
import { print } from "#src/print.ts";
import { test } from "node:test";

const boxedEnum = "enum T { .mk(box fn () -> ()) }";
const lower = (source: string, moduleName = "m"): Program => {
  const program = lowerModule(elaborate(parse(source), { defaultInteger: { kind: "integer", name: "i32" } }), moduleName);
  assert.doesNotThrow(() => checkLmir(program));
  return program;
};

await test("Lumo lowering: id preserves precisely its boxed enum capture", () => {
  assert.equal(print(lower(`${boxedEnum} fn id(v: T): T = { v }`)), "type T = (`m#T.mk`, thunk fn () -> return ())\n\nfn id[c: capture] (v: T at {c}): return T at {c} :=\n  return { v }\n");
});

await test("Lumo lowering: Option variant tags include the module and enum", () => {
  assert.equal(print(lower("enum T { .unit } enum Option { .some(T), .none }")), "type T = `m#T.unit`\n\ntype Option = (`m#Option.some`, T) | `m#Option.none`\n");
});

await test("Lumo lowering: shadowed lets keep separate names and the outer initializer", () => {
  assert.equal(print(lower("fn shadow() = { let x = (); let x = x; x }")), "fn shadow (): return () :=\n  let x = return { () } in let x$ = return { x } in return { x$ }\n");
});

await test("Lumo lowering: unused boxed parameters do not widen the return capture", () => {
  assert.equal(print(lower(`${boxedEnum} fn first(a: T, b: T): T = { let x = a; x }`)), "type T = (`m#T.mk`, thunk fn () -> return ())\n\nfn first[c: capture, c$: capture] (a: T at {c}, b: T at {c$}): return T at {c} :=\n  let x = return { a } in return { x }\n");
});

await test("Lumo lowering: enum construction thunks a closure and calls id with a value", () => {
  const program = lower(`${boxedEnum} fn id(v: T): T = v fn main(): T = id(T.mk(fn () = ()))`);
  assert.match(print(program), /fn main \(\): return T :=\n {2}id\(\{ \(`m#T.mk`, thunk \{ fn \(\): return \(\) := return \{ \(\) \} \}\) \}\)/u);
});

await test("Lumo lowering: a wrapper call propagates only the callee result dependencies", () => {
  const program = lower(`${boxedEnum} fn first(a: T, b: T): T = a fn wrapper(a: T, b: T): T = first(a, b)`);
  assert.match(print(program), /fn wrapper\[c: capture, c\$: capture\] \(a: T at \{c\}, b: T at \{c\$\}\): return T at \{c\}/u);
});

await test("Lumo lowering: declarations, parameters and expressions retain source locations", () => {
  const source = elaborate(parse(`${boxedEnum}\nfn id(v: T): T = v`), { defaultInteger: { kind: "integer", name: "i32" } });
  const program = lowerModule(source, "m");
  const [type, fn] = program.declarations;
  assert.equal(type.loc, source.enums[0].loc);
  assert.equal(fn.loc, source.functions[0].loc);
  assert.equal(fn.kind, "functionDeclaration");
  assert.equal(fn.parameters[0].loc, source.functions[0].parameters[0].loc);
  assert.equal(fn.body.loc, source.functions[0].body.loc);
  assert.doesNotThrow(() => checkLmir(program));
});

await test("Lumo lowering: closures with box-containing results fail at the closure", () => {
  assert.throws(() => lower(`${boxedEnum}\nfn mk(t: T): box fn () -> T = fn (): T = t`), {
    message: "2:31: closures with box-containing parameters or results are not yet supported",
    loc: { line: 2, column: 31 },
  });
});

await test("Lumo lowering: closures with box-containing parameters fail at the closure", () => {
  assert.throws(() => lower(`${boxedEnum}\nfn mk(): box fn (T) -> () = fn (t: T) = ()`), {
    message: "2:29: closures with box-containing parameters or results are not yet supported",
    loc: { line: 2, column: 29 },
  });
});

await test("Lumo lowering: generic calls retain captures in the matching type argument", () => {
  assert.equal(print(lower(`${boxedEnum} fn id[A](v: A): A = v fn w(a: T, b: T): T = id(a)`)), "type T = (`m#T.mk`, thunk fn () -> return ())\n\nfn id[A] (v: A): return A :=\n  return { v }\n\nfn w[c: capture, c$: capture] (a: T at {c}, b: T at {c$}): return T at {c} :=\n  id[T at {c}]({ a })\n");
});

await test("Lumo lowering: fresh capture names avoid enum names", () => {
  assert.equal(print(lower("enum c { .mk(box fn () -> ()) } fn id(v: c): c = v")), "type c = (`m#c.mk`, thunk fn () -> return ())\n\nfn id[c$: capture] (v: c at {c$}): return c at {c$} :=\n  return { v }\n");
});

await test("Lumo lowering: a closure retains its enclosing type parameter and free value", () => {
  assert.equal(print(lower("fn f[c](v: c): box fn () -> c = fn (): c = v")), "fn f[c] (v: c): return thunk fn () -> return c :=\n  return { thunk { fn (): return c := return { v } } }\n");
});
