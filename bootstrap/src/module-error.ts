// A compile error in one module of a linked program, so the caller can say which file it is in.
export class ModuleError extends Error {
  public readonly module: string;

  public constructor(module: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "ModuleError";
    this.module = module;
  }
}

// An error's message, after the module it is in when that is not the one being compiled, whose lines its place counts.
export const reported = (error: unknown, root: string): string => {
  const message = error instanceof Error ? error.message : String(error);
  return error instanceof ModuleError && error.module !== root ? `module ${error.module}: ${message}` : message;
};
