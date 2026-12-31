import type { OsString } from "#runtime/os-string.ts";
import { osString } from "#runtime/os-string.ts";

// Core's Raise[Missing], which an operation that declares it is handed: raise ends the operation with what it returns.
interface MissingHandler { readonly raise: (capabilities: () => readonly [], error: Readonly<Record<string, never>>) => never }
// Std.cli's Args.
interface ArgsHandler {
  readonly len: () => number | bigint;
  readonly get: (capabilities: () => readonly [MissingHandler], at: number | bigint) => OsString;
}

// What a program is started with: the bytes of its arguments, and whether its usize is 64 bits, which it holds as a bigint.
interface Given { readonly words: readonly (readonly number[])[]; readonly wide: boolean }

// Args over the arguments the program was given.
const argsRuntime = ({ words, wide }: Given): ArgsHandler => ({
  len: () => wide ? BigInt(words.length) : words.length,
  get: (capabilities, at): OsString => {
    const word = words.at(Number(at));
    return word === undefined ? capabilities()[0].raise(() => [], {}) : osString(word, wide);
  },
});

export { argsRuntime };
export type { ArgsHandler, Given };
