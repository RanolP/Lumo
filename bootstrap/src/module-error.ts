// A compile error in one module of a linked program, so the caller can say which file it is in.
export class ModuleError extends Error {
  public readonly module: string;

  public constructor(module: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "ModuleError";
    this.module = module;
  }
}
