// Differential check: Lean `lumo_lower` vs TS `lower` on proofs/diff/out/*.json.
// Run from the repo root after `sh proofs/diff/export-all.sh` and `lake -d proofs build`:
//   node proofs/diff/compare.mjs
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "out");
const exe = join(here, "..", ".lake", "build", "bin", "lumo_lower");

// Parse the canonical one-line LTIR text and rename every binder (let, fn params, pattern
// captures) to b0, b1, ... in binding order, so outputs are compared up to alpha-equivalence.
// TS names dup copies with fresh %n; Lean names them %dup:x, which can shadow in nested captures.
const tokenize = (s) => s.match(/\x60[^\x60]*\x60|=>|:=|[(){},|=]|[^\s(){},|=]+/g) ?? [];
const parseLine = (line) => {
  const t = tokenize(line);
  let i = 0;
  const peek = () => t[i];
  const eat = (x) => { if (t[i] !== x) throw new Error("expected " + x + " got " + t[i] + " in: " + line); i++; };
  const list = (item, close) => { const xs = []; if (peek() !== close) { xs.push(item()); while (peek() === ",") { i++; xs.push(item()); } } eat(close); return xs; };
  const pat = () => {
    const x = t[i++];
    if (x === "(") return { k: "tup", ps: list(pat, ")") };
    if (x.startsWith("\x60")) return { k: "tag", t: x };
    return { k: "cap", x };
  };
  const expr = () => {
    const x = peek();
    if (x === "let") { i++; const n = t[i++]; eat("="); const v = expr(); eat("in"); return { k: "let", n, v, b: expr() }; }
    if (x === "match") { i++; const v = expr(); eat("{"); const cs = []; do { if (peek() === "|") i++; const p = pat(); eat("=>"); cs.push({ p, b: expr() }); } while (peek() === "|"); eat("}"); return { k: "match", v, cs }; }
    if (x === "fn") { i++; eat("("); const ps = list(() => t[i++], ")"); eat("=>"); return { k: "fn", ps, b: expr() }; }
    if (x === "thunk") { i++; eat("{"); const b = expr(); eat("}"); return { k: "thunk", b }; }
    if (x === "force" || x === "return" || x === "dup" || x === "drop") { i++; return { k: x, e: expr() }; }
    let e;
    if (x === "(") { i++; e = { k: "tuple", es: list(expr, ")") }; }
    else if (x.startsWith("\x60")) { i++; e = { k: "tag", t: x }; }
    else { i++; e = { k: "var", x }; }
    while (peek() === "(") { i++; e = { k: "call", f: e, as: list(expr, ")") }; }
    return e;
  };
  eat("fn"); const name = t[i++]; eat("("); const ps = list(() => t[i++], ")"); eat(":=");
  const body = expr();
  if (i !== t.length) throw new Error("trailing tokens in: " + line);
  return { name, ps, body };
};
const normalize = (text) => text.trim().split("\n").map((line) => {
  const { name, ps, body } = parseLine(line);
  let next = 0;
  const bind = (env, x) => { if (x === "_") return [env, x]; const y = "b" + next++; return [new Map(env).set(x, y), y]; };
  const pat = (env, p) => {
    if (p.k === "tag") return [env, p.t];
    if (p.k === "cap") return bind(env, p.x);
    const out = []; for (const q of p.ps) { const [e2, s] = pat(env, q); env = e2; out.push(s); }
    return [env, "(" + out.join(", ") + ")"];
  };
  const go = (env, e) => {
    switch (e.k) {
      case "var": return env.get(e.x) ?? e.x;
      case "tag": return e.t;
      case "tuple": return "(" + e.es.map((x) => go(env, x)).join(", ") + ")";
      case "call": return go(env, e.f) + "(" + e.as.map((x) => go(env, x)).join(", ") + ")";
      case "let": { const v = go(env, e.v); const [e2, n] = bind(env, e.n); return "let " + n + " = " + v + " in " + go(e2, e.b); }
      case "match": return "match " + go(env, e.v) + " { " + e.cs.map((c) => { const [e2, p] = pat(env, c.p); return p + " => " + go(e2, c.b); }).join(" | ") + " }";
      case "fn": { let e2 = env; const ns = e.ps.map((p) => { const [e3, n] = bind(e2, p); e2 = e3; return n; }); return "fn(" + ns.join(", ") + ") => " + go(e2, e.b); }
      case "thunk": return "thunk { " + go(env, e.b) + " }";
      default: return e.k + " " + go(env, e.e);
    }
  };
  let env = new Map();
  const names = ps.map((p) => { const [e2, n] = bind(env, p); env = e2; return n; });
  return "fn " + name + "(" + names.join(", ") + ") := " + go(env, body);
}).join("\n");

let failed = 0;
for (const json of readdirSync(out).filter((f) => f.endsWith(".json")).sort()) {
  const base = json.slice(0, -5);
  const lean = normalize(execFileSync(exe, [join(out, json)], { encoding: "utf8" }));
  const ts = normalize(readFileSync(join(out, base + ".ts.txt"), "utf8"));
  if (lean === ts) console.log(`match    ${base}`);
  else { failed++; console.log(`MISMATCH ${base}\n  lean: ${lean}\n  ts:   ${ts}`); }
}
process.exit(failed === 0 ? 0 : 1);
