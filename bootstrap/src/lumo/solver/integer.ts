const zero = 0n;
const one = 1n;
const minusOne = -1n;

// Rounds towards negative infinity, as bigint division does not.
const floorDivide = (dividend: bigint, divisor: bigint): bigint => {
  const quotient = dividend / divisor;
  return dividend % divisor !== zero && (dividend < zero) !== (divisor < zero) ? quotient + minusOne : quotient;
};

const magnitude = (value: bigint): bigint => value < zero ? -value : value;

const greatest = (values: readonly bigint[]): bigint => {
  let [most] = values;
  for (const value of values) {
    if (value > most) { most = value; }
  }
  return most;
};

const commonDivisor = (left: bigint, right: bigint): bigint => right === zero ? magnitude(left) : commonDivisor(right, left % right);

// Zero when there are no values.
const gcd = (values: Readonly<Iterable<bigint>>): bigint => {
  let divisor = zero;
  for (const value of values) { divisor = commonDivisor(value, divisor); }
  return divisor;
};

export { floorDivide, gcd, greatest, magnitude, minusOne, one, zero };
