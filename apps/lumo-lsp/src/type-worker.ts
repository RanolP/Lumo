// The type check of one package, in a worker thread so the server keeps answering while it runs (tooling.typ, 메모리와
// 실행). The server stops a worker whose check went stale and starts another.
import { LineIndex } from "lumo-lint/src/text.ts";
import { Syntax } from "lumo-lint/src/syntax.ts";
import type { TypeRequest } from "#lsp/checker.ts";
import { Workspace } from "lumo-lint/src/project.ts";
import { checkFile } from "lumo-lint/src/check.ts";
import { parentPort } from "node:worker_threads";
import { toLsp } from "#lsp/lsp-diagnostic.ts";
import { typedPass } from "lumo-lint/src/analyze.ts";

const respond = async (request: Readonly<TypeRequest>): Promise<void> => {
  const workspace = new Workspace();
  for (const [path, text] of request.open) { workspace.open(path, text); }
  const checked = await checkFile(workspace, request.file);
  const { root } = await workspace.projectOf(request.file);
  const open = await Promise.all(request.open.map(async ([path, text]) => {
    const project = await workspace.projectOf(path);
    const syntax = new Syntax(text);
    return project.root === root ? [{ path, diagnostics: typedPass(path, syntax, checked).map((diagnostic) => toLsp(diagnostic, syntax.lines)) }] : [];
  }));
  // A compiler error in a file that is not open is reported there too.
  const closed = await Promise.all(checked.diagnostics.filter((diagnostic) => !request.open.some(([path]) => path === diagnostic.path)).map(async (diagnostic) => {
    const lines = new LineIndex(await workspace.text(diagnostic.path));
    return { path: diagnostic.path, diagnostics: [toLsp(diagnostic, lines)] };
  }));
  parentPort?.postMessage({ generation: request.generation, files: [...open.flat(), ...closed] });
};

parentPort?.on("message", (request: Readonly<TypeRequest>) => { void respond(request); });
