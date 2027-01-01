// Emit a Lumo program to one JS module with the bootstrap of a given checkout, so two compiler versions build the same program.
//
//   node emit-at.ts <checkout> <out.mjs> <root-module> <root.lumo>... [--module name=file.lumo]... [--append "<lumo source>"]
//
// <checkout> is a repository root (this one, or a `git worktree add --detach <dir> <rev>` of the baseline).
// The root module is the concatenation of its files plus --append, which is where a bench `fn main(...)` goes.
// Every program links core, as vesta does.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const [checkoutArg, out, root] = args;
const checkout = checkoutArg === undefined ? undefined : resolve(checkoutArg);
const take = (flag: string): string[] => args.flatMap((value, index) => (args[index - 1] === flag ? [value] : []));
const files = args.slice(3).filter((value, index, all) => !value.startsWith("--") && !(all[index - 1] ?? "").startsWith("--"));
if (checkout === undefined || out === undefined || root === undefined || files.length === 0) {
  console.error("usage: emit-at.ts <checkout> <out.mjs> <root-module> <root.lumo>... [--module name=file.lumo]... [--append source]");
  process.exit(2);
}

const { linkLmir, linkLumo } = await import(`${checkout}/bootstrap/src/link.ts`);
const { readCoreModules } = await import(`${checkout}/bootstrap/src/core-files.ts`);
const { emit } = await import(`${checkout}/bootstrap/src/target/javascript.ts`);
const finished = async (): Promise<unknown> => {
  const { finishLmir } = await import(`${checkout}/bootstrap/src/finish.ts`);
  const { computing: queries } = await import(`${checkout}/bootstrap/src/query.ts`);
  return finishLmir(linkLmir(linked, root, { queries }), queries);
};
// A generated module calls core.* without importing it; vesta adds the import, so do the same here.
const source = ["import core\n", ...files.map((file) => readFileSync(file, "utf8")), ...take("--append").map((text) => `\n${text}\n`)].join("");
const modules = take("--module").map((pair) => {
  const [name, file] = pair.split("=");
  return { name, package: name, source: readFileSync(file ?? "", "utf8") };
});
const linked = [{ name: root, package: root, source }, ...modules, ...(await readCoreModules())];
// Checkouts from before liblumoc have linkLumo.
const program = linkLumo === undefined ? await finished() : linkLumo(linked, root);
writeFileSync(out, emit(program, { mode: "js", root}));
console.log(`${out}: ${readFileSync(out).length} bytes`);
