// Integers arrive as numbers, or as bigints where the type's range exceeds the exact numbers; Strings as JavaScript strings.
type Integer = number | bigint;
// A value of core's Option or Result: a variant alone, or the object of one with its field.
type Unit = string | number | boolean;
type Tagged = Unit | { readonly some: { readonly "0": Integer } } | { readonly ok: { readonly "0": Integer } } | { readonly err: { readonly "0": Unit } };
interface CastHandler {
  readonly cast: (capabilities: unknown, value: Integer) => Integer;
  readonly try_cast: (capabilities: unknown, value: Integer) => Tagged;
}
interface DecimalHandler {
  readonly itoa: (capabilities: unknown, value: Integer) => string;
  readonly atoi: (capabilities: unknown, text: string) => Tagged;
}
// An IntCast key with its target type's range, or a Decimal key with its type's range.
type Ranged = readonly (readonly [string, string, string])[];

// This factory is embedded in emitted modules, so all of its runtime dependencies are arguments.
// Cast is Rust's integer `as`: the value modulo the target type's size, moved into its range. Try_cast gives none for a
// Value outside the range. Atoi reads as Rust's from_str_radix does: an optional sign, `-` only where the type has
// Negative values, then digits, each of which either is not a digit or overflows the type first; it gives the
// ParseIntError kind Rust's IntErrorKind names. Values gives the values of core's variants without fields by their
// Paths, such as `Option.none`.
export const conversionRuntime = (casts: Ranged, decimals: Ranged, values: Readonly<Record<string, Unit>>): Readonly<Record<string, CastHandler | DecimalHandler>> => {
  // A type whose range lies within Number.MAX_SAFE_INTEGER of zero represents its values as numbers.
  const limits = { zero: 0n, one: 1n, numberMaximum: 9_007_199_254_740_991n };
  const unit = (name: string): Unit => values[name] ?? name;
  const represent = (value: bigint, minimum: string, maximum: string): Integer => BigInt(minimum) >= -limits.numberMaximum && BigInt(maximum) <= limits.numberMaximum ? Number(value) : value;
  const wrap = (value: bigint, minimum: bigint, maximum: bigint): bigint => ((value - minimum) % (maximum - minimum + limits.one) + maximum - minimum + limits.one) % (maximum - minimum + limits.one) + minimum;
  const castings = casts.map(([key, minimum, maximum]): readonly [string, CastHandler] => [key, {
    cast: (_capabilities: unknown, value: Integer): Integer => represent(wrap(BigInt(value), BigInt(minimum), BigInt(maximum)), minimum, maximum),
    try_cast: (_capabilities: unknown, value: Integer): Tagged => BigInt(value) >= BigInt(minimum) && BigInt(value) <= BigInt(maximum) ? { some: { 0: represent(BigInt(value), minimum, maximum) } } : unit("Option.none"),
  }]);
  const decimal = (): ((text: string, minimum: string, maximum: string) => Tagged) => {
    const ten = 10n;
    // The digits after a sign accumulate toward the sign's side, stopping at the first that is not a digit or overflows.
    const scan = (digits: string, negative: boolean, [minimum, maximum]: readonly [bigint, bigint]): string | bigint => {
      let value = limits.zero;
      for (const character of digits) {
        if (character < "0" || character > "9") { return "ParseIntError.invalid_digit"; }
        value = value * ten + (negative ? -BigInt(character) : BigInt(character));
        if (value > maximum || value < minimum) { return negative ? "ParseIntError.neg_overflow" : "ParseIntError.pos_overflow"; }
      }
      return value;
    };
    const kind = (text: string, range: readonly [bigint, bigint]): string | bigint => {
      const negative = range[0] < limits.zero && text.startsWith("-");
      const digits = negative || text.startsWith("+") ? text.slice(1) : text;
      if (text === "") { return "ParseIntError.empty"; }
      return digits === "" ? "ParseIntError.invalid_digit" : scan(digits, negative, range);
    };
    const parse = (text: string, minimum: string, maximum: string): Tagged => {
      const parsed = kind(text, [BigInt(minimum), BigInt(maximum)]);
      return typeof parsed === "string" ? { err: { 0: unit(parsed) } } : { ok: { 0: represent(parsed, minimum, maximum) } };
    };
    return parse;
  };
  const parse = decimal();
  const texts = decimals.map(([key, minimum, maximum]): readonly [string, DecimalHandler] => [key, { itoa: (_capabilities: unknown, value: Integer): string => String(value), atoi: (_capabilities: unknown, text: string): Tagged => parse(text, minimum, maximum) }]);
  return Object.fromEntries<CastHandler | DecimalHandler>([...castings, ...texts]);
};
