// Integers arrive as numbers, or as bigints where the type's values exceed 32 bits; Strings as JavaScript strings.
type Integer = number | bigint;
type Option = string | readonly [string, Integer];
interface CastHandler {
  readonly cast: (capabilities: unknown, value: Integer) => Integer;
  readonly try_cast: (capabilities: unknown, value: Integer) => Option;
}
interface DecimalHandler {
  readonly itoa: (capabilities: unknown, value: Integer) => string;
  readonly atoi: (capabilities: unknown, text: string) => Option;
}
// An IntCast key with its target type's range, or a Decimal key with its type's range.
type Ranged = readonly (readonly [string, string, string])[];

// This factory is embedded in emitted modules, so all of its runtime dependencies are arguments.
// Cast is Rust's integer `as`: the value modulo the target type's size, moved into its range. Try_cast and atoi give none
// For a value outside the range. Atoi takes what Rust's str::parse takes, an optional sign then decimal digits, `-` only
// Where the type has negative values; options names Option's none and some tags.
export const conversionRuntime = (casts: Ranged, decimals: Ranged, options: readonly [string, string]): Readonly<Record<string, CastHandler | DecimalHandler>> => {
  const maximumNumberInteger = 4_294_967_295n;
  const zero = 0n;
  const one = 1n;
  const represent = (value: bigint, maximum: string): Integer => BigInt(maximum) <= maximumNumberInteger ? Number(value) : value;
  const checked = (value: bigint | undefined, minimum: string, maximum: string): Option => value === undefined || value < BigInt(minimum) || value > BigInt(maximum) ? options[0] : [options[1], represent(value, maximum)];
  const wrap = (value: bigint, minimum: bigint, maximum: bigint): bigint => {
    const size = maximum - minimum + one;
    return ((value - minimum) % size + size) % size + minimum;
  };
  const castings = casts.map(([key, minimum, maximum]): readonly [string, CastHandler] => [key, {
    cast: (_capabilities: unknown, value: Integer): Integer => represent(wrap(BigInt(value), BigInt(minimum), BigInt(maximum)), maximum),
    try_cast: (_capabilities: unknown, value: Integer): Option => checked(BigInt(value), minimum, maximum),
  }]);
  const parse = (text: string, minimum: string, maximum: string): Option => checked((BigInt(minimum) < zero ? /^[+-]?[0-9]+$/u : /^\+?[0-9]+$/u).test(text) ? BigInt(text) : undefined, minimum, maximum);
  const texts = decimals.map(([key, minimum, maximum]): readonly [string, DecimalHandler] => [key, { itoa: (_capabilities: unknown, value: Integer): string => String(value), atoi: (_capabilities: unknown, text: string): Option => parse(text, minimum, maximum) }]);
  return Object.fromEntries<CastHandler | DecimalHandler>([...castings, ...texts]);
};
