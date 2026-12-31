// Core's Raise[Missing], which an operation that declares it is handed: raise ends the operation with what it returns.
interface MissingHandler { readonly raise: (capabilities: () => readonly [], error: Readonly<Record<string, never>>) => never }
// Std.cli's Args.
interface ArgsHandler {
  readonly len: () => number | bigint;
  readonly get: (capabilities: () => readonly [MissingHandler], at: number | bigint) => string;
}

// What a program is started with: its arguments, and whether its usize is 64 bits, which it holds as a bigint.
interface Given { readonly words: readonly string[]; readonly wide: boolean }

// Args over the arguments the program was given.
const argsRuntime = ({ words, wide }: Given): ArgsHandler => ({
  len: () => wide ? BigInt(words.length) : words.length,
  get: (capabilities, at) => words.at(Number(at)) ?? capabilities()[0].raise(() => [], {}),
});

export { argsRuntime };
export type { ArgsHandler, Given };
