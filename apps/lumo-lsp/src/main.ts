// Runs the Lumo language server on stdin and stdout (tooling.typ, lumo-lsp).
import { Connection } from "#lsp/rpc.ts";
import { Server } from "#lsp/server.ts";

const server = new Server(new Connection(process.stdout), (code) => {
  process.exitCode = code;
  process.stdin.destroy();
});
Connection.listen(process.stdin, (message) => { server.handle(message); });
