// What emit() produces: a module whose main runs the program against the capabilities it is given.
interface EmittedModule {
  readonly main: (capabilities: unknown) => unknown;
}

const isEmittedModule = (value: unknown): value is EmittedModule => typeof value === "object" && value !== null && "main" in value && typeof value.main === "function";

// Imports an emitted module from a file or data URL; undefined when it does not export a main function.
const importEmitted = async (url: string): Promise<EmittedModule | undefined> => {
  const module: unknown = await import(url);
  return isEmittedModule(module) ? module : undefined;
};

export { type EmittedModule, importEmitted };
