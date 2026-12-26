import { floorDivide, minusOne, one, zero } from "#src/lumo/solver/integer.ts";

// The sum of coefficient × variable, plus a constant. No coefficient is zero.
interface Linear {
  readonly coefficients: Readonly<ReadonlyMap<number, bigint>>;
  readonly constant: bigint;
}

const constant = (value: bigint): Linear => ({ coefficients: new Map(), constant: value });

const variable = (name: number): Linear => ({ coefficients: new Map([[name, one]]), constant: zero });

// Returns left + factor × right.
const add = (left: Linear, right: Linear, factor = one): Linear => {
  const coefficients = new Map(left.coefficients);
  for (const [name, coefficient] of right.coefficients) {
    const sum = (coefficients.get(name) ?? zero) + factor * coefficient;
    if (sum === zero) { coefficients.delete(name); } else { coefficients.set(name, sum); }
  }
  return { coefficients, constant: left.constant + factor * right.constant };
};

// Returns left - right.
const subtract = (left: Linear, right: Linear): Linear => add(left, right, minusOne);

const scale = (linear: Linear, factor: bigint): Linear => add(constant(zero), linear, factor);

const substitute = (linear: Linear, name: number, value: Linear): Linear => {
  const coefficient = linear.coefficients.get(name);
  if (coefficient === undefined) { return linear; }
  const rest = new Map(linear.coefficients);
  rest.delete(name);
  return add({ coefficients: rest, constant: linear.constant }, value, coefficient);
};

// Divides the coefficients, which the divisor divides, and rounds the constant down.
const divide = ({ coefficients, constant: offset }: Linear, divisor: bigint): Linear => ({
  coefficients: new Map(Array.from(coefficients.keys(), (name) => [name, (coefficients.get(name) ?? zero) / divisor])),
  constant: floorDivide(offset, divisor),
});

// Equal for two linears over the same variables with the same coefficients, whatever their constants.
const shape = ({ coefficients }: Linear): string => [...coefficients.keys()].toSorted((left, right) => left - right).map((name) => `${name}*${coefficients.get(name)}`).join(" ");

export { add, constant, divide, scale, shape, substitute, subtract, variable };
export type { Linear };
