// Integers arrive as numbers, or as bigints where the type's values exceed 32 bits; Strings as JavaScript strings.
type Integer = number | bigint;
type Option = string | readonly [string, Integer];
interface WidenHandler { readonly widen: (capabilities: unknown, value: Integer) => Integer }
interface DecimalHandler {
  readonly itoa: (capabilities: unknown, value: Integer) => string;
  readonly atoi: (capabilities: unknown, text: string) => Option;
}
// A Widen key and its target type's maximum, and a Decimal key with its type's range and signedness.
type Widened = readonly (readonly [string, string])[];
type Decimals = readonly (readonly [string, string, string])[];

// This factory is embedded in emitted modules, so all of its runtime dependencies are arguments.
// Widen gives its value the representation of the target type, since every value of the source fits it. atoi takes what
// Rust's str::parse takes, an optional sign then decimal digits, `-` only where the type has negative values; options
// Names Option's none and some tags.
export const conversionRuntime = (widened: Widened, decimals: Decimals, options: readonly [string, string]): Readonly<Record<string, WidenHandler | DecimalHandler>> => {
  const maximumNumberInteger = 4_294_967_295n;
  const zero = 0n;
  const represent = (value: bigint, maximum: string): Integer => BigInt(maximum) <= maximumNumberInteger ? Number(value) : value;
  const widens = widened.map(([key, maximum]): readonly [string, WidenHandler] => [key, { widen: (_capabilities: unknown, value: Integer): Integer => represent(BigInt(value), maximum) }]);
  const parse = (text: string, minimum: string, maximum: string): Option => {
    const digits = BigInt(minimum) < zero ? /^[+-]?[0-9]+$/u : /^\+?[0-9]+$/u;
    const value = digits.test(text) ? BigInt(text) : undefined;
    return value === undefined || value < BigInt(minimum) || value > BigInt(maximum) ? options[0] : [options[1], represent(value, maximum)];
  };
  const texts = decimals.map(([key, minimum, maximum]): readonly [string, DecimalHandler] => [key, { itoa: (_capabilities: unknown, value: Integer): string => String(value), atoi: (_capabilities: unknown, text: string): Option => parse(text, minimum, maximum) }]);
  return Object.fromEntries<WidenHandler | DecimalHandler>([...widens, ...texts]);
};
