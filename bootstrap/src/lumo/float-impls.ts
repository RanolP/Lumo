import type { Template, Writing } from "#src/lumo/impl-templates.ts";
import { bitsInteger, holdsFloat, holdsRange, isFloatName } from "#src/types/floats.ts";
import type { Declaration } from "#src/lumo/syntax.ts";
import { integerRange } from "#src/types/integers.ts";

// The impls of each float type the program names, over core's float caps (core's float.lumo).

const arithmetic: readonly Template[] = ["Add", "Sub", "Mul", "Div", "Rem"].map((cap) => {
  const operation = cap.toLowerCase();
  return { cap: "FloatAdd", text: `impl Source: ${cap}[Source] { type Output = Source; fn ${operation}(left: Source, right: Source): Source = Float${cap}.${operation}(left, right); }` };
});
const perType: readonly Template[] = [
  ...arithmetic,
  { cap: "FloatMul", text: "impl Source: Neg { type Output = Source; fn neg(value: Source): Source = FloatMul.mul(value, -1.0); }" },
  { cap: "FloatCompare", text: "impl Source: PartialEq { fn eq(left: Source, right: Source): Bool = match FloatCompare.compare(left, right) { Option.some(Ordering.equal) => Bool.true, _ => Bool.false }; }" },
  { cap: "FloatCompare", text: "impl Source: PartialOrd { fn partial_cmp(left: Source, right: Source): Option[Ordering] = FloatCompare.compare(left, right); }" },
  { cap: "FloatText", text: `impl Source {
    fn to_string(self: Self): String = FloatText.write(self);
    fn parse{Raise[ParseFloatError]}(text: String): Self = match FloatText.read(text) { Result.ok(value) => value, Result.err(error) => Raise.raise(error) };
    fn infinity(): Self = FloatDiv.div(1.0, 0.0);
    fn nan(): Self = FloatDiv.div(0.0, 0.0);
    fn is_nan(self: Self): Bool = match FloatCompare.compare(self, self) { Option.none => Bool.true, _ => Bool.false };
    fn is_finite(self: Self): Bool = match FloatCompare.compare(FloatSub.sub(self, self), 0.0) { Option.none => Bool.false, _ => Bool.true };
    fn abs(self: Self): Self = match FloatCompare.compare(self, 0.0) { Option.some(Ordering.less) => Neg.neg(self), Option.some(Ordering.equal) => 0.0, _ => self };
    fn sqrt(self: Self): Self = FloatSqrt.sqrt(self);
    fn mul_add(self: Self, by: Self, add: Self): Self = FloatFused.mul_add(self, by, add);
    fn floor(self: Self): Self = FloatWhole.floor(self);
    fn ceil(self: Self): Self = FloatWhole.ceil(self);
    fn trunc(self: Self): Self = FloatWhole.trunc(self);
    fn round_ties_even(self: Self): Self = FloatWhole.round_ties_even(self);
    fn max(self: Self, other: Self): Self = match (FloatCompare.compare(self, self), FloatCompare.compare(other, other)) {
      (Option.none, _) => self,
      (_, Option.none) => other,
      _ => { with PartialOrd[Source] = Source.total_order(); match PartialOrd.partial_cmp(self, other) { Option.some(Ordering.less) => other, _ => self } },
    };
    fn min(self: Self, other: Self): Self = Neg.neg(Source.max(Neg.neg(self), Neg.neg(other)));
    fn next_up(self: Self): Self = match (FloatCompare.compare(self, 0.0), FloatCompare.compare(self, Source.infinity())) {
      (Option.none, _) => self,
      (_, Option.some(Ordering.equal)) => self,
      (Option.some(Ordering.equal), _) => { let least: Bits = 1; FloatBits.from_bits(least) },
      (Option.some(Ordering.greater), _) => { let bits: Bits = FloatBits.to_bits(self); FloatBits.from_bits(bits + 1) },
      (Option.some(Ordering.less), _) => { let bits: Bits = FloatBits.to_bits(self); FloatBits.from_bits(bits - 1) },
    };
    fn next_down(self: Self): Self = Neg.neg(Source.next_up(Neg.neg(self)));
    fn to_bits(self: Self): Bits = FloatBits.to_bits(self);
    fn from_bits(bits: Bits): Self = FloatBits.from_bits(bits);
    impl total_order() = Source: PartialOrd {
      fn partial_cmp(left: Source, right: Source): Option[Ordering] = match FloatCompare.compare(left, right) {
        Option.some(Ordering.equal) => FloatCompare.compare(FloatDiv.div(1.0, left), FloatDiv.div(1.0, right)),
        Option.some(order) => Option.some(order),
        Option.none => match (FloatCompare.compare(left, left), FloatCompare.compare(right, right)) {
          (Option.none, Option.none) => Option.some(Ordering.equal),
          (Option.none, _) => Option.some(Ordering.greater),
          _ => Option.some(Ordering.less),
        },
      };
    };
  }` },
];
// Per pair of a float type and another number type: From where the target holds every value of the source, FromNearest to
// Any float type, and TryFrom both ways.
const lossless: Template = { cap: "FloatNearest", text: "impl Target: From[Source] { fn from(value: Source): Target = FloatNearest.nearest(value); }" };
const rounding: Template = { cap: "FloatNearest", text: "impl Target: FromNearest[Source] { fn from_nearest(value: Source): Target = FloatNearest.nearest(value); }" };
const exact: Template = { cap: "FloatExact", text: "impl Target: TryFrom[Source] { type Error = TryFromFloatError; fn try_from(value: Source): Target = match FloatExact.exact(value) { Option.some(v) => v, Option.none => Raise.raise(TryFromFloatError) }; }" };

// Whether a float type holds every value of another number type, whatever width a target gives usize and isize.
const holdsAll = (target: string, source: string): boolean => {
  if (isFloatName(source)) { return holdsFloat(target, source); }
  const range = source.endsWith("size") ? undefined : integerRange(source);
  return range !== undefined && holdsRange(target, range);
};

/**
 * The impls of the float types among a program's number types.
 * @param {readonly string[]} numbers The program's number types.
 * @param {Writing} writing What writes the impls of templates.
 * @returns {readonly Declaration[]} The impls, none for a program without floats.
 */
const floatImpls = (numbers: readonly string[], writing: Writing): readonly Declaration[] => {
  const floats = numbers.filter((name) => isFloatName(name));
  if (floats.length === 0) { return []; }
  const [ofType, toFloat, widening, toInteger] = [perType, [rounding, exact], [lossless, rounding, exact], [exact]].map((templates) => writing(templates));
  const own = floats.flatMap((name) => ofType({ Source: name, Bits: bitsInteger(name) }));
  const pairs = floats.flatMap((name) => numbers.flatMap((other) => other === name ? [] : [[name, other] as const]));
  const into = pairs.flatMap(([name, other]) => (holdsAll(name, other) ? widening : toFloat)({ Source: other, Target: name }));
  return [...own, ...into, ...pairs.flatMap(([name, other]) => isFloatName(other) ? [] : toInteger({ Source: name, Target: other }))];
};

export { floatImpls };
