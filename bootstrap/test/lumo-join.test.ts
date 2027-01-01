/* oxlint-disable eslint/no-magic-numbers -- the arm counts and the bounds they give */
// What is known after a match or if that gives a value (lumo.typ, 아는 사실): one arm was taken, with its facts and value.
import assert from "node:assert/strict";
import { linkLmir } from "./linking.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();
const link = (source: string): void => {
  linkLmir([{ name: "demo", package: "demo", source: `${source}\nfn main(): i32 = 1\n` }, { name: "core", package: "core", source: core }], "demo");
};
const rejected = (source: string): void => {
  assert.throws(() => { link(source); }, /(?:ensures|the where of \w+).* is not (?:established|decided)/u, source);
};

type Choice = (subject: string, count: number, value: (index: number) => string) => string;
const numbered = (count: number): readonly number[] => Array.from({ length: count }, (_unused, index) => index);
const matched: Choice = (subject, count, value) => `match ${subject} { ${numbered(count - 1).map((index) => `${index} => ${value(index)}, `).join("")}_ => ${value(count - 1)} }`;
const chained: Choice = (subject, count, value) => `${numbered(count - 1).map((index) => `if ${subject} == ${index} { ${value(index)} } else `).join("")}{ ${value(count - 1)} }`;
const choices: readonly Choice[] = [matched, chained];
const sizes = [4, 8, 16];
const counting = (index: number): string => String(index + 1);

const single = (choice: Choice, count: number, bound: number): string => `fn f(x: i32): i32 ensures return <= ${bound} = { let r = ${choice("x", count, counting)}; r }`;

await test("a value chosen among 4, 8 or 16 arms is within what every arm gives", () => {
  for (const choice of choices) {
    for (const count of sizes) {
      link(single(choice, count, count));
      rejected(single(choice, count, count - 1));
      // Only a middle arm breaks the bound.
      rejected(`fn f(x: i32): i32 ensures return <= ${count} = { let r = ${choice("x", count, (index) => index === 2 ? "99" : counting(index))}; r }`);
    }
  }
});

await test("what an arm knows of its value holds with it", () => {
  for (const choice of choices) {
    for (const count of sizes) {
      const source = (bound: string): string => `fn f(x: i32): i32 ensures 0 <= return && return <= ${bound} = { let r = ${choice("x", count, (index) => index === count - 1 ? "0" : "x + 1")}; r }`;
      link(source(String(count)));
      rejected(source(String(count - 2)));
    }
  }
});

const sequence = (choice: Choice, { matches, count, bound }: { readonly matches: number; readonly count: number; readonly bound: number }): string => {
  const names = ["a", "b", "c"].slice(0, matches);
  const lets = names.map((name) => `let ${name} = ${choice(`x${name}`, count, counting)};`).join(" ");
  return `fn f(xa: i32, xb: i32, xc: i32): i32 ensures return <= ${bound} = { ${lets} ${names.join(" + ")} }`;
};

await test("two and three values chosen in sequence add up", () => {
  for (const choice of choices) {
    for (const count of sizes) {
      for (const matches of [2, 3]) {
        link(sequence(choice, { matches, count, bound: matches * count }));
        rejected(sequence(choice, { matches, count, bound: matches * count - 1 }));
      }
    }
  }
});

await test("a value chosen inside an arm of another is known", () => {
  for (const choice of choices) {
    for (const count of sizes) {
      const inner = (index: number): string => index === 0 ? choice("y", count, counting) : "0";
      const source = (bound: number): string => `fn f(x: i32, y: i32): i32 ensures return <= ${bound} = { let r = ${choice("x", count, inner)}; r }`;
      link(source(count));
      rejected(source(count - 1));
      const through = (bound: number): string => `fn f(x: i32, y: i32): i32 ensures return <= ${bound} = { let r = ${choice("x", count, (index) => `{ let s = ${inner(index)}; s }`)}; r }`;
      link(through(count));
      rejected(through(count - 1));
    }
  }
});

const die = "fn die(): ! = die()\n";

await test("an arm that does not return says nothing of the value, and rules out its own case", () => {
  for (const choice of choices) {
    for (const count of sizes) {
      const body = choice("x", count, (index) => index === 1 ? "die()" : counting(index));
      link(`${die}fn f(x: i32): i32 ensures return <= ${count} && x != 1 = { let r = ${body}; r }`);
      rejected(`${die}fn f(x: i32): i32 ensures return <= ${count} && x != 2 = { let r = ${body}; r }`);
    }
  }
});

await test("nothing is known to return past arms that all abort, or past the one that does", () => {
  // All arms abort: nothing after them returns.
  link(`${die}fn f(x: i32): i32 ensures return === 0 = { let r: i32 = match x { 0 => die(), _ => die() }; r }`);
  link(`${die}fn f(x: i32): i32 ensures 0 <= return = { if 0 <= x { () } else { die() }; x }`);
  rejected(`${die}fn f(x: i32): i32 ensures 1 <= return = { if 0 <= x { () } else { die() }; x }`);
});

const ranged = "struct Range { from: i32, to: i32 } where from <= to\n";

await test("a chosen value meets a where", () => {
  for (const choice of choices) {
    for (const count of sizes) {
      const source = (from: number): string => `${ranged}fn f(x: i32): Range = { let r = ${choice("x", count, counting)}; Range { from: ${from}, to: r } }`;
      link(source(1));
      rejected(source(2));
      const both = (low: string): string => `${ranged}fn f(x: i32): Range = { let a = ${choice("x", count, counting)}; let b = ${choice("x", count, () => low)}; Range { from: b, to: a } }`;
      link(both("1"));
      rejected(both("2"));
    }
  }
});

await test("a chosen value is known wherever it stands", () => {
  for (const count of sizes) {
    const body = matched("x", count, counting);
    link(`fn id(n: i32): i32 ensures return === n = n\nfn f(x: i32): i32 ensures return <= ${count} = id(${body})`);
    rejected(`fn id(n: i32): i32 ensures return === n = n\nfn f(x: i32): i32 ensures return <= ${count - 1} = id(${body})`);
    link(`fn f(x: i32): i32 ensures return <= ${count + 1} = { ${body} } + 1`);
    rejected(`fn f(x: i32): i32 ensures return <= ${count} = { ${body} } + 1`);
  }
});

await test("a value chosen by guards or given by a call is known", () => {
  for (const count of sizes) {
    const guarded = (bound: number): string => `fn f(x: i32): i32 ensures 0 <= return && return <= ${bound} = { let r = match x { ${numbered(count).map((index) => `n if n == ${index} => n, `).join("")}_ => 0 }; r }`;
    link(guarded(count));
    rejected(guarded(count - 2));
    const flag = (bound: number): string => `fn low(n: i32): Bool ensures return -> n <= ${count} = n <= ${count}\nfn f(x: i32): i32 ensures return <= ${bound} = { let ok = ${matched("x", count, (index) => `low(${index})`)}; if ok && x <= ${count} { x } else { 0 } }`;
    link(flag(count));
    rejected(flag(count - 1));
  }
});

// A condition runs nothing, so an arm that would abort leaves the value unknown there rather than ruling its case out.
await test("a condition bounds no value that one of its arms aborts for", () => {
  rejected(`${die}fn f(x: i32): i32 ensures return <= match x { 0 => die(), _ => 1 } = 1`);
  link(`${die}fn f(x: i32): i32 ensures x != 0 -> return <= match x { 0 => die(), _ => 1 } = 1`);
});

// The arms after one that always matches are never taken: they must not leave the prover a choice to make.
await test("a match whose first arm always matches is its value", () => {
  const count = 16;
  const lets = ["a", "b", "c"].map((name) => `let ${name} = ${matched("y", count, (index) => `x + ${index}`)};`).join(" ");
  const first = "match (x, y) { ((n | n), _) => 2, (_, 1) => x, _ => x }";
  link(`fn f(x: i32, y: i32): i32 ensures return === x || return === 2 = { ${lets} let r = ${first}; if a + b + c < 0 { r } else { r } }`);
});

const assigned = (bound: number): string => `fn f(mut x: i32): i32 ensures 0 <= return && return <= ${bound} = { match x { 0 => { x = 1; }, 1 => { x = 2; }, _ => { x = 0; } }; x }`;

await test("what one arm knows is not known after the others", () => {
  rejected("fn f(x: i32): i32 ensures x === 0 = { let r = match x { 0 => 1, _ => 2 }; r }");
  rejected("fn f(x: i32): i32 ensures return === 1 = { let r = if x == 0 { 1 } else { 2 }; r }");
  rejected("fn f(x: i32): i32 ensures return === 2 = { let r = match x { 0 => 1, 1 => 2, _ => 2 }; r }");
  rejected("fn pos(n: i32): i32 ensures 0 < return = 1\nfn f(x: i32, y: i32): i32 ensures 0 < return = { let r = match x { 0 => pos(y), 1 => pos(y), _ => y }; r }");
  rejected("fn f(mut x: i32): i32 ensures return <= 2 = { match x { 0 => { x = 1; }, 1 => { x = 2; }, _ => () }; x }");
  link(assigned(2));
  rejected(assigned(1));
});
