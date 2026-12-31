/* oxlint-disable no-bitwise, no-magic-numbers -- IEEE 754's formats are these numbers, and a float's parts are its bits */
// The float caps of JavaScript's host (core's float.lumo), and the one rounding all of Lumo's float operations share,
// Which the compiler reads literals with too. An emitted module embeds every function here (`embedded`), so each reaches
// Only the others and what JavaScript itself has.

// A binary format: its precision, the exponent of its smallest value above 0, and the bits of its infinity. Bits hold no
// Sign here.
interface Format { readonly precision: bigint; readonly lowest: bigint; readonly infinity: bigint }
// A numerator and a denominator above 0; or a mantissa and an exponent, mantissa * 2^exponent.
type Pair = readonly [bigint, bigint];
const formatOf = (type: string): Format => type === "f32"
  ? { precision: 24n, lowest: -149n, infinity: 0x7F_80_00_00n }
  : { precision: 53n, lowest: -1074n, infinity: 0x7F_F0_00_00_00_00_00_00n };

const bitLength = (value: bigint): bigint => BigInt(value.toString(2).length);
// The fraction divided by 2^exponent.
const scaled = ([numerator, denominator]: Pair, exponent: bigint): Pair => exponent < 0n ? [numerator << -exponent, denominator] : [numerator, denominator << exponent];
// The exponent of the last place the format keeps of a fraction above 0: its quotient there is precision bits long, or
// Shorter among the subnormals.
const lastPlace = (fraction: Pair, { precision, lowest }: Format): bigint => {
  const guess = bitLength(fraction[0]) - bitLength(fraction[1]) - precision;
  const [above, below] = scaled(fraction, guess + 1n);
  const exponent = above / below >= 1n << (precision - 1n) ? guess + 1n : guess;
  return exponent < lowest ? lowest : exponent;
};
// The bits of a fraction, 0 or above, rounded once to the format, ties to even; past the largest value, infinity's.
const nearestBits = (fraction: Pair, format: Format): bigint => {
  if (fraction[0] === 0n) { return 0n; }
  const exponent = lastPlace(fraction, format);
  const [top, bottom] = scaled(fraction, exponent);
  const [quotient, rest] = [top / bottom, (top % bottom) * 2n];
  const up = rest > bottom || (rest === bottom && quotient % 2n === 1n);
  // The leading 1 of a normal quotient adds one to the exponent field, as a carry into the next power of two does.
  const bits = ((exponent - format.lowest) << (format.precision - 1n)) + quotient + (up ? 1n : 0n);
  return bits < format.infinity ? bits : format.infinity;
};
// The mantissa and the exponent of a finite value's bits.
const partsOf = (bits: bigint, { precision, lowest }: Format): Pair => {
  const width = precision - 1n;
  const [field, fraction] = [bits >> width, bits & ((1n << width) - 1n)];
  return field === 0n ? [fraction, lowest] : [fraction | (1n << width), lowest + field - 1n];
};

// A value from its bits, and back. Every NaN is one value, so its bits are always the same: an engine may pick any NaN's.
const fromBits = (type: string, bits: bigint): number => {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, bits);
  return type === "f32" ? view.getFloat32(4) : view.getFloat64(0);
};
const toBits = (type: string, value: number): bigint => {
  const view = new DataView(new ArrayBuffer(8));
  if (type === "f32") { view.setFloat32(4, value); } else { view.setFloat64(0, value); }
  const { precision, infinity } = formatOf(type);
  return Number.isNaN(value) ? infinity | (1n << (precision - 2n)) : view.getBigUint64(0);
};
// The float nearest to a fraction with the sign of its numerator.
const nearestFloat = (type: string, [numerator, denominator]: Pair): number => numerator < 0n
  ? -fromBits(type, nearestBits([-numerator, denominator], formatOf(type)))
  : fromBits(type, nearestBits([numerator, denominator], formatOf(type)));
const roundTo = (type: string, value: number): number => type === "f32" ? Math.fround(value) : value;

const signedParts = (value: number): Pair => {
  const [mantissa, exponent] = partsOf(toBits("f64", Math.abs(value)), formatOf("f64"));
  return [value < 0 ? -mantissa : mantissa, exponent];
};
// Left * right + add for finite operands, rounded once. A 0 the sum gives has the sign f64 arithmetic gives it.
const fused = (type: string, [left, right, add]: readonly [number, number, number]): number => {
  const [[first, firstPower], [second, secondPower], [third, thirdPower]] = [signedParts(left), signedParts(right), signedParts(add)];
  const power = firstPower + secondPower;
  const lowest = power < thirdPower ? power : thirdPower;
  const sum = ((first * second) << (power - lowest)) + (third << (thirdPower - lowest));
  if (sum === 0n) { return left * right === 0 ? left * right + add : 0; }
  return nearestFloat(type, scaled([sum, 1n], -lowest));
};
const mulAdd = (type: string, [left, right, add]: readonly [number, number, number]): number => {
  if (Number.isFinite(left) && Number.isFinite(right)) { return Number.isFinite(add) ? fused(type, [left, right, add]) : add; }
  return left * right + add;
};
const roundTiesEven = (value: number): number => {
  const whole = Math.trunc(value);
  const rest = Math.abs(value - whole);
  if (rest < 0.5 || (rest === 0.5 && whole % 2 === 0)) { return whole; }
  return value < 0 ? whole - 1 : whole + 1;
};

// In quarters of the last place, whatever lies between low and high rounds to the value middle; so do both ends when `ends`.
interface Interval { readonly low: bigint; readonly middle: bigint; readonly high: bigint; readonly ends: boolean }
const intervalOf = (mantissa: bigint, smaller: boolean): Interval => ({ low: mantissa * 4n - (smaller ? 1n : 2n), middle: mantissa * 4n, high: mantissa * 4n + 2n, ends: mantissa % 2n === 0n });
// The whole number nearest to an interval's middle * top / bottom that lies in the interval, ties to even, if one does.
const digitsIn = ({ low, middle, high, ends }: Interval, [top, bottom]: Pair): bigint | undefined => {
  const [below, rest] = [middle * top / bottom, (middle * top % bottom) * 2n];
  const reads = (digits: bigint): boolean => {
    const [least, at, most] = [low * top, digits * bottom, high * top];
    return digits > 0n && (ends ? least <= at && at <= most : least < at && at < most);
  };
  const nearer = rest < bottom || (rest === bottom && below % 2n === 0n) ? [below, below + 1n] : [below + 1n, below];
  return nearer.find((digits) => reads(digits));
};
// The digits and the power of ten of the shortest decimal that reads back as a finite value above 0, and of those the
// Closest to it.
const shortest = (type: string, value: number): Pair => {
  const format = formatOf(type);
  const [mantissa, exponent] = partsOf(toBits(type, value), format);
  // The values below a power of two are twice as close.
  const interval = intervalOf(mantissa, mantissa === 1n << (format.precision - 1n) && exponent > format.lowest);
  for (let power = BigInt(Math.floor(Math.log10(value)) + 2); ; power -= 1n) {
    const digits = digitsIn(interval, scaled(power < 0n ? [10n ** -power, 1n] : [1n, 10n ** power], 2n - exponent));
    if (digits !== undefined) { return [digits, power]; }
  }
};
// The text of digits * 10^power, with an exponent from 1e16 on and below 1e-4, and always a `.` or an `e`.
const writeDecimal = ([digits, power]: Pair): string => {
  const text = digits.toString().replace(/0+$/u, "");
  // The value is 0.text * 10^point.
  const point = Number(power) + digits.toString().length;
  if (point > 16 || point < -3) { return `${text.slice(0, 1)}${text.length > 1 ? "." : ""}${text.slice(1)}e${point - 1}`; }
  return point > 0 ? `${text.slice(0, point).padEnd(point, "0")}.${text.slice(point) || "0"}` : `0.${"0".repeat(-point)}${text}`;
};
const writeFloat = (type: string, value: number): string => {
  if (Number.isNaN(value)) { return "NaN"; }
  if (value < 0 || Object.is(value, -0)) { return `-${writeFloat(type, -value)}`; }
  if (value === 0) { return "0.0"; }
  return Number.isFinite(value) ? writeDecimal(shortest(type, value)) : "inf";
};
// The bits a decimal's magnitude rounds to, from its digits before and after the point and its exponent. The number is
// Below 10^place and at least a tenth of that, so one far outside every format needs no digits.
const decimalBits = (type: string, { whole, fraction, exponent }: Readonly<Record<"whole" | "fraction" | "exponent", string>>): bigint => {
  const digits = `${whole}${fraction}`.replace(/^0+/u, "");
  const power = BigInt(exponent) - BigInt(fraction.length);
  const place = power + BigInt(digits.length);
  if (digits === "" || place < -400n) { return 0n; }
  const format = formatOf(type);
  if (place > 400n) { return format.infinity; }
  return nearestBits(power < 0n ? [BigInt(digits), 10n ** -power] : [BigInt(digits) * 10n ** power, 1n], format);
};
// The magnitude of a text without its sign, or undefined for one that is no number.
const readMagnitude = (type: string, text: string): number | undefined => {
  if (/^inf(?:inity)?$/iu.test(text)) { return Infinity; }
  if (/^nan$/iu.test(text)) { return Number.NaN; }
  const groups = /^(?<whole>[0-9]*)(?:\.(?<fraction>[0-9]*))?(?:e(?<exponent>[+-]?[0-9]+))?$/iu.exec(text)?.groups;
  const [whole = "", fraction = "", exponent = "0"] = [groups?.whole, groups?.fraction, groups?.exponent];
  return `${whole}${fraction}` === "" ? undefined : fromBits(type, decimalBits(type, { whole, fraction, exponent }));
};
// The value of a text, or the kind of ParseFloatError it raises. A number past the largest value is an error, and one
// Closer to 0 than to any other value is 0.
const readFloat = (type: string, text: string): number | "empty" | "invalid" | "pos_overflow" | "neg_overflow" => {
  if (text === "") { return "empty"; }
  const [negative, unsigned] = [text.startsWith("-"), text.replace(/^[+-]/u, "")];
  const magnitude = readMagnitude(type, unsigned);
  if (magnitude === undefined) { return "invalid"; }
  if (magnitude === Infinity && !/^inf/iu.test(unsigned)) { return negative ? "neg_overflow" : "pos_overflow"; }
  return negative ? -magnitude : magnitude;
};

// Core's variants by their paths, each as the function that builds it from its field.
type Values = Readonly<Record<string, (field?: unknown) => unknown>>;
// Integers arrive as numbers, or as bigints where the type's range exceeds the exact numbers.
type Numeric = number | bigint;
// A float cap main requires: its key, its name, its type arguments, and the range of the integer it converts to or "".
interface Instance { readonly key: string; readonly cap: string; readonly self: string; readonly other: string; readonly minimum: string; readonly maximum: string }
const convertedTo = (type: string, value: Numeric): number => typeof value === "bigint" ? nearestFloat(type, [value, 1n]) : roundTo(type, value);
// The value as the other type when that is the same number: every NaN is, and an integer is in the integer type's range.
const exactly = ({ other, minimum, maximum }: Instance, value: Numeric): Numeric | undefined => {
  if (minimum === "") {
    const near = convertedTo(other, value);
    const same = typeof value === "bigint" ? Number.isFinite(near) && BigInt(near) === value : near === value || Number.isNaN(near);
    return same ? near : undefined;
  }
  if (!Number.isInteger(value)) { return undefined; }
  const [whole, low, high] = [BigInt(value), BigInt(minimum), BigInt(maximum)];
  if (whole < low || whole > high) { return undefined; }
  return low < -9_007_199_254_740_991n || high > 9_007_199_254_740_991n ? whole : Number(whole);
};
const ordering = (left: number, right: number): string => {
  if (left < right) { return "Ordering.less"; }
  return left > right ? "Ordering.greater" : "Ordering.equal";
};
// The operations of a float cap. F64 arithmetic rounded to f32 rounds as if once for each of + - * / % and sqrt, since
// F64 has more than twice f32's digits.
const floatOperations = (instance: Instance, values: Values): unknown => {
  const { cap, self, other } = instance;
  const build = (name: string, field?: unknown): unknown => values[name]?.(field) ?? name;
  const option = (value: unknown): unknown => value === undefined ? build("Option.none") : build("Option.some", value);
  const read = (text: string): unknown => {
    const value = readFloat(self, text);
    return typeof value === "number" ? build("Result.ok", value) : build("Result.err", build(`ParseFloatError.${value}`));
  };
  const caps: Readonly<Record<string, unknown>> = {
    FloatAdd: { add: (_capabilities: unknown, left: number, right: number): number => roundTo(self, left + right) },
    FloatSub: { sub: (_capabilities: unknown, left: number, right: number): number => roundTo(self, left - right) },
    FloatMul: { mul: (_capabilities: unknown, left: number, right: number): number => roundTo(self, left * right) },
    FloatDiv: { div: (_capabilities: unknown, left: number, right: number): number => roundTo(self, left / right) },
    FloatRem: { rem: (_capabilities: unknown, left: number, right: number): number => roundTo(self, left % right) },
    FloatSqrt: { sqrt: (_capabilities: unknown, value: number): number => roundTo(self, Math.sqrt(value)) },
    FloatFused: { mul_add: (...[, left, right, add]: readonly [unknown, number, number, number]): number => mulAdd(self, [left, right, add]) },
    FloatWhole: {
      floor: (_capabilities: unknown, value: number): number => Math.floor(value),
      ceil: (_capabilities: unknown, value: number): number => Math.ceil(value),
      trunc: (_capabilities: unknown, value: number): number => Math.trunc(value),
      round_ties_even: (_capabilities: unknown, value: number): number => roundTiesEven(value),
    },
    FloatCompare: { compare: (_capabilities: unknown, left: number, right: number): unknown => option(Number.isNaN(left) || Number.isNaN(right) ? undefined : build(ordering(left, right))) },
    FloatBits: {
      to_bits: (_capabilities: unknown, value: number): Numeric => self === "f32" ? Number(toBits(self, value)) : toBits(self, value),
      from_bits: (_capabilities: unknown, bits: Numeric): number => fromBits(self, BigInt(bits)),
    },
    FloatNearest: { nearest: (_capabilities: unknown, value: Numeric): number => convertedTo(other, value) },
    FloatExact: { exact: (_capabilities: unknown, value: Numeric): unknown => option(exactly(instance, value)) },
    FloatText: { write: (_capabilities: unknown, value: number): string => writeFloat(self, value), read: (_capabilities: unknown, text: string): unknown => read(text) },
  };
  return caps[cap];
};
const floatRuntime = (instances: readonly Instance[], values: Values): Readonly<Record<string, unknown>> => Object.fromEntries(instances.map((instance) => [instance.key, floatOperations(instance, values)]));

// The functions above as source an emitted module embeds.
const embedded = { formatOf, bitLength, scaled, lastPlace, nearestBits, partsOf, fromBits, toBits, nearestFloat, roundTo, signedParts, fused, mulAdd, roundTiesEven, intervalOf, digitsIn, shortest, writeDecimal, writeFloat, decimalBits, readMagnitude, readFloat, convertedTo, exactly, ordering, floatOperations, floatRuntime };
const floatSource = `((instances, values) => { ${Object.entries(embedded).map(([name, code]: readonly [string, unknown]) => `const ${name} = ${String(code)};`).join("\n")}\nreturn floatRuntime(instances, values); })`;

export { floatSource, formatOf, fromBits, nearestBits, partsOf, readFloat, toBits, writeFloat };
export type { Instance };
