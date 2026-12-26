import type { Question, Vocabulary } from "./solver-terms.ts";
import { ask, verdict } from "./solver-terms.ts";
import assert from "node:assert/strict";
import { cases } from "./solver-cases.ts";
import { solve } from "#src/lumo/solver/solve.ts";
import { test } from "node:test";

const vocabulary: Vocabulary = {
  datas: {
    Color: { red: {}, green: {}, blue: {} },
    Option: { none: {}, some: { value: "Int" } },
    Pair: { pair: { first: "Int", second: "Bool" } },
    List: { nil: {}, cons: { head: "Int", tail: "List" } },
  },
  symbols: {
    "p": "Bool", "q": "Bool", "r": "Bool", "x": "Int", "y": "Int", "z": "Int", "f": "Int", "g": "Int", len: "Int", "h": "Int",
    flag: "Int", shade: "Color", maybe: "Option", whole: "Pair", float: "f64",
  },
};

const proves = (facts: readonly string[], goal: string): void => {
  assert.equal(verdict(vocabulary, { facts, goal }), "proved", `${facts.join(" ")} ⊢ ${goal}`);
};
const refutes = (facts: readonly string[], goal: string): void => {
  assert.equal(verdict(vocabulary, { facts, goal }), "counterexample", `${facts.join(" ")} ⊬ ${goal}`);
};

await Promise.all(cases.flatMap(({ name, vocabulary: words, proved, weakened }) => [
  test(`${name} is proved`, () => { assert.equal(verdict(words, proved), "proved"); }),
  test(`${name} without what makes it true is not proved`, () => { assert.equal(verdict(words, weakened), "counterexample"); }),
]));

await test("boolean structure splits into cases", () => {
  proves(["(or p q)", "(=> p r)", "(=> q r)"], "r");
  refutes(["(or p q)", "(=> p r)"], "r");
  proves(["(= p q)", "(not q)"], "(not p)");
  proves(["(not (and p q))", "p"], "(not q)");
  proves([], "(or p (not p))");
  proves(["false"], "p");
  refutes([], "false");
});

await test("equal arguments give equal results, under one symbol only", () => {
  proves(["(= x y)"], "(= (f x z) (f y z))");
  proves(["(= (f (f (f x))) x)", "(= (f (f (f (f (f x))))) x)"], "(= (f x) x)");
  // Two impls of len are two functions.
  refutes(["(= x y)"], "(= (len#A x) (len#B y))");
  refutes(["(= (f x) (f y))"], "(= x y)");
});

await test("arithmetic is over the integers", () => {
  proves(["(= (* 2 x) 1)"], "false");
  proves(["(< x y)"], "(<= (+ x 1) y)");
  refutes(["(<= x y)"], "(< x y)");
  // Two opposite bounds are an equality however their terms were written.
  proves(["(<= 0 (+ (* -1 x) y))", "(<= 0 (+ (* -1 y) x))"], "(= x y)");
  proves(["(>= x 0)", "(> 2 x)", "(!= x 0)"], "(= x 1)");
  // Pugh's example: rational solutions, no integer one, and no variable that projects out exactly.
  const sum = "(+ (* 11 x) (* 13 y))";
  const difference = "(- (* 7 x) (* 9 y))";
  proves([`(<= 27 ${sum})`, `(<= ${sum} 45)`, `(<= -10 ${difference})`, `(<= ${difference} 4)`], "false");
  refutes([`(<= 27 ${sum})`, `(<= ${sum} 45)`, `(<= -10 ${difference})`], "false");
});

await test("machine integer ranges are exact beyond 2^53", () => {
  const top = "18446744073709551615";
  proves([`(<= x ${top})`, `(>= x ${top})`], `(= x ${top})`);
  refutes([`(<= x ${top})`, "(>= x 18446744073709551614)"], `(= x ${top})`);
});

await test("equalities flow between arithmetic and congruence", () => {
  proves(["(<= x y)", "(<= y x)"], "(= (f x) (f y))");
  proves(["(= x y)"], "(<= (g x) (g y))");
  proves(["(<= x y)", "(<= y x)", "(= (g (f x)) 0)"], "(= (g (f y)) 0)");
  // The integers are not convex: x is 0 or 1 without either being implied.
  proves(["(<= 0 x)", "(<= x 1)", "(!= (f x) (f 0))"], "(= (f x) (f 1))");
  refutes(["(<= x y)"], "(= (f x) (f y))");
});

await test("a product of two variables is opaque, a product with a constant is not", () => {
  proves(["(= x y)"], "(= (* x z) (* y z))");
  proves(["(<= x y)", "(<= y x)"], "(= (* x z) (* y z))");
  proves([], "(= (* x y) (* y x))");
  proves(["(= x y)"], "(= (* x z) (* z y))");
  proves(["(= x 3)"], "(= (* x (+ 1 1)) 6)");
  refutes(["(= x 2)", "(= y 3)"], "(= (* x y) 6)");
});

await test("constructors are injective, variants differ and a field of a constructor is its argument", () => {
  proves(["(= (Option.some x) (Option.some y))"], "(= x y)");
  proves([], "(!= (Option.some x) (Option.none))");
  proves([], "(= (Option.some.value (Option.some x)) x)");
  proves(["(= maybe (Option.some x))"], "(and (Option.some? maybe) (not (Option.none? maybe)))");
  refutes([], "(= (Option.some.value maybe) x)");
});

await test("a struct rebuilt from all its fields is that value", () => {
  proves([], "(= (Pair.pair (Pair.pair.first whole) (Pair.pair.second whole)) whole)");
  refutes([], "(= (Pair.pair (Pair.pair.first whole) true) whole)");
  proves(["(Pair.pair.second whole)"], "(= (Pair.pair (Pair.pair.first whole) true) whole)");
});

await test("a value of an enum is one of its variants", () => {
  const [red, green, blue] = ["red", "green", "blue"].map((color) => `(!= shade (Color.${color}))`);
  proves([red, green, blue], "false");
  refutes([red, green], "false");
  proves(["(not (Color.red? shade))", "(not (Color.green? shade))"], "(= shade (Color.blue))");
  proves([], "(or (Color.red? shade) (Color.green? shade) (Color.blue? shade))");
  proves(["(not (Option.none? maybe))"], "(= maybe (Option.some (Option.some.value maybe)))");
  // A function of a type with two values takes at most two values.
  proves(["(!= (flag p) (flag q))", "(!= (flag q) (flag r))"], "(= (flag p) (flag r))");
});

await test("a field of a variant no value takes contradicts nothing", () => {
  const empty: Vocabulary = { datas: { Never: {}, Either: { left: { value: "Never" }, right: {} } }, symbols: { either: "Either" } };
  // Splitting either builds its left variant, whose field has no value: that must not rule out the right one.
  assert.equal(verdict(empty, { facts: ["(= either either)"], goal: "false" }), "counterexample");
});

// Either.left takes a value of the type named, so where that type has no value either is right.
const lacking = (datas: Vocabulary["datas"], name: string): Vocabulary => ({
  datas: { ...datas, Never: {}, Either: { left: { value: name }, right: {} } },
  symbols: { either: "Either" },
});

await test("a type with variants but no values proves nothing either", () => {
  const lone = lacking({ Box: { full: { item: "Never" } } }, "Box");
  const loop = lacking({ Loop: { loop: { next: "Loop" } } }, "Loop");
  const two = lacking({ Box: { full: { item: "Never" }, spare: { item: "Never" } } }, "Box");
  const mutual = lacking({ Ping: { ping: { next: "Pong" } }, Pong: { pong: { next: "Ping" } } }, "Ping");
  const unread = "(Either.left.value either)";
  // Each fact reads a field either = right does not have, so none may rule that model out.
  const unproved: readonly (readonly [Vocabulary, string])[] = [
    [lone, `(not (Box.full? ${unread}))`],
    [loop, `(not (Loop.loop? ${unread}))`],
    [two, `(not (Box.full? ${unread}))`],
    [two, `(and (not (Box.full? ${unread})) (not (Box.spare? ${unread})))`],
    [mutual, `(not (Ping.ping? ${unread}))`],
    [mutual, `(not (Pong.pong? (Ping.ping.next ${unread})))`],
  ];
  for (const [given, fact] of unproved) { assert.equal(verdict(given, { facts: [fact], goal: "false" }), "counterexample", fact); }
});

await test("bools are arguments and fields", () => {
  proves(["p", "q"], "(= (h p) (h q))");
  proves(["(= p (< x y))", "(< x y)"], "(= (h p) (h true))");
  proves([], "(= (h (and p q)) (h (and q p)))");
  refutes(["p"], "(= (h p) (h q))");
  proves(["(= (Pair.pair x p) (Pair.pair y true))"], "p");
});

await test("opaque values such as floats are related by identity alone", () => {
  proves([], "(= float#nan float#nan)");
  refutes([], "(= float#one float#two)");
});

await test("an ill-sorted problem throws", () => {
  assert.throws(() => verdict(vocabulary, { facts: ["(= x p)"], goal: "p" }), /ill-sorted/u);
  assert.throws(() => verdict(vocabulary, { facts: [], goal: "x" }), /ill-sorted/u);
  assert.throws(() => verdict(vocabulary, { facts: ["(= (f p) 0)"], goal: "(= (f x) 0)" }), /signatures/u);
  assert.throws(() => verdict(vocabulary, { facts: [], goal: "(Color.pink? shade)" }), /no variant/u);
  assert.throws(() => solve({ datas: [{ name: "Twice", variants: [{ name: "one", fields: [] }, { name: "one", fields: [] }] }], facts: [], goal: { kind: "bool", value: true } }), /declared twice/u);
  assert.throws(() => verdict({ symbols: { shade: "Color" } }, { facts: [], goal: "(Color.red? shade)" }), /not declared/u);
});

const range = (length: number): readonly number[] => Array.from({ length }, (_unused, index) => index);
const numbered = (names: readonly string[]): Vocabulary => ({ symbols: Object.fromEntries(names.map((name) => [name, "Int"])) });

// V0 <= v1 <= … <= vn gives v0 <= vn.
const chain = (length: number): readonly [Vocabulary, Question] => {
  const links = range(length + 1).map((index) => `v${index}`);
  return [numbered(links), { facts: range(length).map((index) => `(<= v${index} v${index + 1})`), goal: `(<= v0 v${length})` }];
};

// N numbers, each 0 or 1, have a sum of at least 0: no case of one choice says anything about another.
const choices = (count: number): readonly [Vocabulary, Question] => {
  const names = range(count).map((index) => `w${index}`);
  let total = "0";
  for (const name of names) { total = `(+ ${total} ${name})`; }
  return [numbered(names), { facts: names.map((name) => `(or (= ${name} 0) (= ${name} 1))`), goal: `(>= ${total} 0)` }];
};

await test("the solver gives up at the step limit, and says so", () => {
  const [words, question] = choices(cases.length);
  const { steps } = ask(words, question);
  assert.deepEqual(ask(words, question, steps), { proved: true, steps });
  assert.deepEqual(ask(words, question, steps - 1), { proved: false, reason: "step limit", steps });
});

await test("disjunctions that say nothing about the goal are not split", () => {
  const idle = range(cases.length * cases.length).map((index) => `w${index}`);
  const words: Vocabulary = { symbols: { ...numbered(idle).symbols, "x": "Int", "y": "Int", "z": "Int" } };
  // Split in the order of their text, the 25 idle choices would come first and take 2^25 branches.
  const facts = [...idle.map((name) => `(or (= ${name} 0) (= ${name} 1))`), "(or (< x y) (= x y))", "(<= y z)"];
  assert.equal(verdict(words, { facts, goal: "(<= x z)" }), "proved");
});

await test("repeating a question or reordering its facts changes neither answer nor steps", () => {
  const mixed: readonly [Vocabulary, Question] = [vocabulary, { facts: ["(or p q)", "(=> p (< x y))", "(=> q (< x y))", "(<= y z)"], goal: "(< x z)" }];
  for (const [words, { facts, goal }] of [chain(cases.length), choices(cases.length), mixed]) {
    const first = ask(words, { facts, goal });
    for (const turn of facts.keys()) {
      const turned = [...facts.slice(turn), ...facts.slice(0, turn)];
      assert.deepEqual(ask(words, { facts: turned, goal }), first);
      assert.deepEqual(ask(words, { facts: turned.toReversed(), goal }), first);
    }
  }
});
