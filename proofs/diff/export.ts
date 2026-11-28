// Differential-check exporter: LMIR -> JSON (pre-lowering core schema) + canonical text of the TS lowering output.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import { checkLmir } from "../../bootstrap/src/typing/program.ts";
import { lower } from "../../bootstrap/src/lowering/lower.ts";
import { parseLmir } from "../../bootstrap/src/parse.ts";
import type * as S from "../../bootstrap/src/syntax.ts";

class Unsupported extends Error {}
const no = (kind: string): never => { throw new Unsupported(kind); };

type J = Record<string, unknown>;
const pat = (p: S.Pattern): J => p.kind === "tagPattern" ? { k: "tag", t: p.value }
  : p.kind === "capturePattern" ? { k: "cap", x: p.name }
  : { k: "tup", ps: p.items.map(pat) };

const ex = (e: S.Value | S.Comput): J => {
  switch (e.kind) {
    case "name": return { k: "var", x: e.name };
    case "tag": return { k: "tag", t: e.value };
    case "tuple": return { k: "tuple", es: e.items.map(ex) };
    case "let": return { k: "let", x: e.name, v: ex(e.value), b: ex(e.body) };
    case "match": return { k: "match", v: ex(e.value), cs: e.cases.map((c) => ({ p: pat(c.pattern), b: ex(c.body) })) };
    case "function": if (e.typeParameters.length > 0) no("function-typeParameters"); return { k: "fn", ps: e.parameters.map((p) => p.name), b: ex(e.body) };
    case "call": if (e.typeArguments.length > 0 || e.capabilityArguments.length > 0) no("call-type/capability-arguments"); return { k: "call", f: ex(e.callee), as: e.arguments.map(ex) };
    case "thunk": return { k: "thunk", b: ex(e.body) };
    case "force": return { k: "force", e: ex(e.value) };
    case "return": return { k: "return", e: ex(e.value) };
    default: return no(e.kind);
  }
};

const cpat = (p: S.Pattern): string => p.kind === "tagPattern" ? "`" + p.value + "`" : p.kind === "capturePattern" ? p.name : "(" + p.items.map(cpat).join(", ") + ")";
const cx = (e: S.Value | S.Comput): string => {
  switch (e.kind) {
    case "name": return e.name;
    case "tag": return "`" + e.value + "`";
    case "tuple": return "(" + e.items.map(cx).join(", ") + ")";
    case "let": return `let ${e.name} = ${cx(e.value)} in ${cx(e.body)}`;
    case "match": return `match ${cx(e.value)} { ${e.cases.map((c) => `${cpat(c.pattern)} => ${cx(c.body)}`).join(" | ")} }`;
    case "function": return `fn(${e.parameters.map((p) => p.name).join(", ")}) => ${cx(e.body)}`;
    case "call": return `${cx(e.callee)}(${e.arguments.map(cx).join(", ")})`;
    case "thunk": return `thunk { ${cx(e.body)} }`;
    case "force": return `force ${cx(e.value)}`;
    case "return": return `return ${cx(e.value)}`;
    case "dup": return `dup ${cx(e.value)}`;
    case "drop": return `drop ${cx(e.value)}`;
    default: { const kind = (e as S.Value | S.Comput).kind; unknownKinds.add(kind); return `UNKNOWN(${kind})`; }
  }
};
const unknownKinds = new Set<string>();

const [file, outdir] = process.argv.slice(2);
if (file === undefined || outdir === undefined) throw new Error("usage: node export.ts <file.lmir> <outdir>");
const base = basename(file, extname(file));
const program = parseLmir(await readFile(resolve(file), "utf8"));
checkLmir(program);
const fns = program.declarations.filter((d): d is S.FunctionDeclaration => d.kind === "functionDeclaration");
let json: J[];
try {
  json = fns.map((d) => { if (d.typeParameters.length > 0) no("fn-typeParameters"); return { name: d.name, params: d.parameters.map((p) => p.name), body: ex(d.body) }; });
} catch (error) {
  if (!(error instanceof Unsupported)) throw error;
  console.log(`UNSUPPORTED ${error.message} (${base})`);
  process.exit(0);
}
const lowered = lower(program).declarations.filter((d): d is S.FunctionDeclaration => d.kind === "functionDeclaration");
const text = lowered.map((d) => `fn ${d.name}(${d.parameters.map((p) => p.name).join(", ")}) := ${cx(d.body)}`).join("\n") + "\n";
await mkdir(resolve(outdir), { recursive: true });
await writeFile(resolve(outdir, base + ".json"), JSON.stringify(json, null, 1) + "\n");
await writeFile(resolve(outdir, base + ".ts.txt"), text);
for (const kind of unknownKinds) console.log(`UNKNOWN ${kind} (${base})`);
console.log(`ok ${base}`);
