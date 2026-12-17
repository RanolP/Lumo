// The type check of one package, in a worker thread so the server keeps answering while it runs (tooling.typ, 메모리와
// 실행). The server stops a worker whose check went stale and starts another.
import { LineIndex } from "lumo-ide/src/text.ts";
import type { TypeRequest } from "#lsp/checker.ts";
import { Workspace } from "lumo-ide/src/project.ts";
import { checkFile } from "lumo-ide/src/check.ts";
import { openCaches } from "lumo-ide/src/cache.ts";
import { parentPort } from "node:worker_threads";
import { syntaxOf } from "lumo-ide/src/syntax.ts";
import { toLsp } from "#lsp/lsp-diagnostic.ts";
import { typedPass } from "lumo-ide/src/analyze.ts";

// The machine's caches, opened once for the worker: a check the server stopped leaves what it finished there.
const caches = openCaches();

const respond = async (request: Readonly<TypeRequest>): Promise<void> => {
  const workspace = new Workspace();
  for (const [path, text] of request.open) { workspace.open(path, text); }
  const opened = await caches;
  const checked = await checkFile(workspace, request.file, opened);
  const { root } = await workspace.projectOf(request.file);
  const open = await Promise.all(request.open.map(async ([path, text]) => {
    const project = await workspace.projectOf(path);
    // The tree the typed rules walked, when the check ran them in this worker.
    const syntax = syntaxOf(text, opened?.lint);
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
