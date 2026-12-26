import type { DataDeclaration, Problem, Sort, Term } from "#src/lumo/solver/syntax.ts";
import assert from "node:assert/strict";
import { solve } from "#src/lumo/solver/solve.ts";
import { test } from "node:test";

// Work that grows faster than the input must either be avoided or be counted against the step limit.

const int: Sort = { kind: "int" };
const bool: Sort = { kind: "bool" };
const data = (name: string): Sort => ({ kind: "data", name });
const call = (symbol: string, sort: Sort): Term => ({ kind: "apply", symbol, sort, args: [] });
const equal = (left: Term, right: Term): Term => ({ kind: "equal", left, right });

// Far above what any of these takes, far below what the growth it guards against would.
const patience = 500;

const quickly = (problem: Problem): void => {
  const start = performance.now();
  solve(problem);
  const spent = performance.now() - start;
  assert.ok(spent < patience, `${spent} ms`);
};

// S0 holds two S1, which holds two S2, and so on: a walk that does not remember types takes 2^length.
const structs = (length: number, last: Sort): readonly DataDeclaration[] => Array.from({ length }, (_unused, index) => {
  const sort = index + 1 === length ? last : data(`S${index + 1}`);
  return { name: `S${index}`, variants: [{ name: "of", fields: [{ name: "a", sort }, { name: "b", sort }] }] };
});

const short = 20;
const long = 200;

await test("a long chain of structs costs no more than the steps counted", () => {
  const value = call("s", data("S0"));
  for (const length of [short, long]) {
    for (const last of [int, bool]) {
      quickly({ datas: structs(length, last), facts: [equal(value, value)], goal: { kind: "bool", value: false } });
    }
  }
});

const depth = 24;

await test("a term used twice at every level is walked once", () => {
  let sum = call("x", int);
  for (let level = 0; level < depth; level += 1) { sum = { kind: "add", left: sum, right: sum }; }
  quickly({ datas: [], facts: [equal(sum, call("y", int))], goal: equal(sum, call("y", int)) });
  let both = call("p", bool);
  for (let level = 0; level < depth; level += 1) { both = { kind: "and", args: [both, both] }; }
  quickly({ datas: [], facts: [both], goal: call("p", bool) });
});

await test("nested if-and-only-ifs are not written out in full", () => {
  let chain = call("p0", bool);
  for (let level = 1; level <= depth; level += 1) { chain = equal(chain, call(`p${level}`, bool)); }
  quickly({ datas: [], facts: [chain], goal: chain });
});
