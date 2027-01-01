// A mistake of the code that calls the compiler, such as a program without its root module: neither the program's author
// Nor the compiler can mend it.
export class MisuseError extends Error {
  public constructor(message: string) {
    super(`liblumoc was called wrongly: ${message}`);
    this.name = "MisuseError";
  }
}
