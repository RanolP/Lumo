// The trapping arithmetic of the JavaScript target: an operation of each integer type a module names, checked against the
// Type's range. A type whose range lies within Number.MAX_SAFE_INTEGER of zero represents its values as numbers, any
// Other as bigints, and each has code of its own, so an engine sees one kind of operand there.
type Operator = "+" | "-" | "*" | "/" | "%";
// A key of evidence with its type's range and its operator.
type Instances = readonly (readonly [string, string, string, Operator])[];
type Trapping = () => readonly [{ readonly trap: (reason?: unknown) => never }];
type Checked<Value> = (capabilities: Trapping, left: Value, right: Value) => Value;
type Operations<Value> = Readonly<Record<Operator, Readonly<Record<string, Checked<Value>>>>>;

const overflow = (capabilities: Trapping): never => capabilities()[0].trap("integer overflow");
const division = (capabilities: Trapping): never => capabilities()[0].trap("division by zero");
// Operands and results are exact, and a result past the range rounds to a number still past it, so the range check stays
// Exact. Adding zero turns a -0 result into 0. MIN / -1 and MIN % -1 trap as in Rust, since the quotient is past the range.
const numbers = (low: number, high: number): Operations<number> => ({
  "+": { trapping_add: (capabilities: Trapping, left: number, right: number): number => {
    const result = left + right;
    return result < low || result > high ? overflow(capabilities) : result;
  } },
  "-": { trapping_sub: (capabilities: Trapping, left: number, right: number): number => {
    const result = left - right;
    return result < low || result > high ? overflow(capabilities) : result;
  } },
  "*": { trapping_mul: (capabilities: Trapping, left: number, right: number): number => {
    const result = left * right + 0;
    return result < low || result > high ? overflow(capabilities) : result;
  } },
  "/": { trapping_div: (capabilities: Trapping, left: number, right: number): number => {
    if (right === 0) { return division(capabilities); }
    const result = (left - left % right) / right + 0;
    return result > high ? overflow(capabilities) : result;
  } },
  "%": { trapping_rem: (capabilities: Trapping, left: number, right: number): number => {
    if (right === 0) { return division(capabilities); }
    return right === -1 && left === low ? overflow(capabilities) : left % right + 0;
  } },
});
// BigInt's / and % round toward zero, as Lumo's do.
const bigints = (low: bigint, high: bigint): Operations<bigint> => {
  const zero = 0n;
  const minusOne = -1n;
  return {
    "+": { trapping_add: (capabilities: Trapping, left: bigint, right: bigint): bigint => {
      const result = left + right;
      return result < low || result > high ? overflow(capabilities) : result;
    } },
    "-": { trapping_sub: (capabilities: Trapping, left: bigint, right: bigint): bigint => {
      const result = left - right;
      return result < low || result > high ? overflow(capabilities) : result;
    } },
    "*": { trapping_mul: (capabilities: Trapping, left: bigint, right: bigint): bigint => {
      const result = left * right;
      return result < low || result > high ? overflow(capabilities) : result;
    } },
    "/": { trapping_div: (capabilities: Trapping, left: bigint, right: bigint): bigint => {
      if (right === zero) { return division(capabilities); }
      const result = left / right;
      return result > high ? overflow(capabilities) : result;
    } },
    "%": { trapping_rem: (capabilities: Trapping, left: bigint, right: bigint): bigint => {
      if (right === zero) { return division(capabilities); }
      return right === minusOne && left === low ? overflow(capabilities) : left % right;
    } },
  };
};
const arithmeticRuntime = (instances: Instances): Readonly<Record<string, unknown>> => {
  const exact = 9_007_199_254_740_991n;
  return Object.fromEntries(instances.map(([key, minimum, maximum, operator]) => {
    const [low, high] = [BigInt(minimum), BigInt(maximum)];
    return [key, low >= -exact && high <= exact ? numbers(Number(low), Number(high))[operator] : bigints(low, high)[operator]];
  }));
};

// The functions above as source an emitted module embeds.
const embedded = { overflow, division, numbers, bigints, arithmeticRuntime };
const arithmeticSource = `((instances) => { ${Object.entries(embedded).map(([name, code]: readonly [string, unknown]) => `const ${name} = ${String(code)};`).join("\n")}\nreturn arithmeticRuntime(instances); })`;

export { arithmeticSource };
