// Runs type checks in a worker thread, the newest one only: a check asked for while another runs stops the worker and
// Starts a fresh one, as the Lean server drops a stale elaboration (tooling.typ, 메모리와 실행).
import type { LspDiagnostic } from "#lsp/lsp-diagnostic.ts";
import { Worker } from "node:worker_threads";

interface TypeRequest { readonly generation: number; readonly file: string; readonly open: readonly (readonly [string, string])[] }
interface TypeResult { readonly generation: number; readonly files: readonly { readonly path: string; readonly diagnostics: readonly LspDiagnostic[] }[] }

const workerUrl = new URL("type-worker.ts", import.meta.url);

class Checker {
  private worker: Worker | undefined = undefined;
  private running = false;
  private generation = 0;
  private timer: NodeJS.Timeout | undefined = undefined;
  private readonly done: (result: Readonly<TypeResult>) => void;

  public constructor(done: (result: Readonly<TypeResult>) => void) {
    this.done = done;
  }

  // Checks file's package once nothing has asked again for delay milliseconds; open gives each open document's text.
  public schedule(file: string, open: () => readonly (readonly [string, string])[], delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.start({ generation: this.generation + 1, file, open: open() }); }, delay);
  }

  public stop(): void {
    clearTimeout(this.timer);
    void this.worker?.terminate();
    this.worker = undefined;
    this.running = false;
  }

  private start(request: Readonly<TypeRequest>): void {
    this.generation = request.generation;
    if (this.running) { this.stop(); }
    this.worker ??= this.spawn();
    this.running = true;
    this.worker.postMessage(request);
  }

  private spawn(): Worker {
    const worker = new Worker(workerUrl);
    worker.on("message", (result: Readonly<TypeResult>) => {
      this.running = false;
      if (result.generation === this.generation) { this.done(result); }
    });
    worker.on("error", (error: unknown) => {
      this.running = false;
      this.worker = undefined;
      process.stderr.write(`lumo-lsp: the type check failed: ${error instanceof Error ? error.message : String(error)}\n`);
    });
    // A worker that ends goes; a stopped one was already let go.
    worker.on("exit", () => { if (this.worker === worker) { this.worker = undefined; } });
    worker.unref();
    return worker;
  }
}

export { Checker };
export type { TypeRequest, TypeResult };
