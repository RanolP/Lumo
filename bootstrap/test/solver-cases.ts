import type { Question, Vocabulary } from "./solver-terms.ts";

// The questions contracts on the standard library ask, each with a variant that lacks what makes it true.

interface Case {
  readonly name: string;
  readonly vocabulary: Vocabulary;
  readonly proved: Question;
  readonly weakened: Question;
}

const fromUtf8: Case = {
  name: "String.from_utf8",
  vocabulary: { symbols: { "valid": "Int", "valid_up_to": "Int", "len": "Int", "b": "Bytes" } },
  proved: { facts: ["(= valid (valid_up_to b 0))", "(= valid (len b))"], goal: "(= (valid_up_to b 0) (len b))" },
  weakened: { facts: ["(= valid (valid_up_to b 0))", "(<= valid (len b))"], goal: "(= (valid_up_to b 0) (len b))" },
};

const bytesGet: Case = {
  name: "Bytes.get",
  vocabulary: { datas: { Option: { none: {}, some: { value: "u8" } } }, symbols: { "get": "Option", "len": "Int", "at": "Int", "b": "Bytes" } },
  proved: { facts: ["(=> (Option.some? (get b at)) (< at (len b)))", "(Option.some? (get b at))"], goal: "(< at (len b))" },
  weakened: { facts: ["(=> (Option.some? (get b at)) (<= at (len b)))", "(Option.some? (get b at))"], goal: "(< at (len b))" },
};

const slicingFacts = ["(<= (+ at n) len)", "(<= 0 at)", "(<= 0 n)"];
const slicingGoal = "(and (< (- (+ at n) 1) len) (< at len))";
const slicing: Case = {
  name: "slicing",
  vocabulary: { symbols: { "at": "Int", "n": "Int", "len": "Int" } },
  proved: { facts: [...slicingFacts, "(!= n 0)"], goal: slicingGoal },
  weakened: { facts: slicingFacts, goal: slicingGoal },
};

const subRangeGoal = "(<= (+ (+ start n) (- len n)) cap)";
const subRange: Case = {
  name: "bounds of a sub-range",
  vocabulary: { symbols: { "start": "Int", "n": "Int", "len": "Int", "cap": "Int" } },
  proved: { facts: ["(<= (+ start len) cap)", "(<= n len)"], goal: subRangeGoal },
  weakened: { facts: ["(<= (+ start len) (+ cap 1))", "(<= n len)"], goal: subRangeGoal },
};

const walkStep = "(=> ok (or (<= (+ (+ at 1) (- n 1)) len) (= (- n 1) 0)))";
const walk: Case = {
  name: "accumulating walk",
  vocabulary: { symbols: { "at": "Int", "n": "Int", "len": "Int", "ok": "Bool" } },
  proved: { facts: [walkStep, "ok", "(< at len)", "(>= n 1)"], goal: "(<= (+ at n) len)" },
  weakened: { facts: [walkStep, "ok", "(>= n 1)"], goal: "(<= (+ at n) len)" },
};

const cases: readonly Case[] = [fromUtf8, bytesGet, slicing, subRange, walk];

export { cases };
