import type { Body, CValue } from "#src/target/c-values.ts";
import type { CSignature, CType } from "#src/target/c-types.ts";
import { held } from "#src/target/c-values.ts";
import { resultC } from "#src/target/c-types.ts";

// How a C function takes its operands (lipir.typ 백엔드 C): as scalars only. A struct or a union passed by value lives in
// Memory of the caller, in its frame or among the operands it was given, and a tail call that hands one on would read it
// After the frame is gone or while writing over it. So the caller splits it into 64-bit words and the callee puts it
// Together again.

const wordBytes = 8;
const byteBits = 8;
// The size and alignment of a C type, at the largest any target gives it: pointers and size_t of 64 bits.
interface Extent { readonly size: number; readonly alignment: number }
const scalar = (size: number): Extent => ({ size, alignment: size });
const pointer = scalar(wordBytes);
// An address and a length.
const block: Extent = { size: wordBytes + wordBytes, alignment: wordBytes };
const intBytes = 4;
const named: ReadonlyMap<string, Extent> = new Map([["int", scalar(intBytes)], ["float", scalar(intBytes)], ["LumoUnit", scalar(1)], ["LumoBlock", block]]);
const nativeExtent = (native: string): Extent => {
  const bits = /^u?int(?<bits>\d+)_t$/u.exec(native)?.groups?.bits;
  return bits === undefined ? named.get(native) ?? pointer : scalar(Number(bits) / byteBits);
};
const aligned = (size: number, alignment: number): number => Math.ceil(size / alignment) * alignment;
const isCompound = ({ kind, native }: CType): boolean => native !== undefined && (kind === "record" || kind === "sum");
// A sum is as large as its largest case, and a record's fields lie one after another.
const compoundExtent = (kind: CType["kind"], parts: readonly Extent[]): Extent => {
  const alignment = Math.max(1, ...parts.map((part) => part.alignment));
  const size = kind === "sum" ? Math.max(0, ...parts.map((part) => part.size)) : parts.reduce((end, part) => aligned(end, part.alignment) + part.size, 0);
  return { size: aligned(size, alignment), alignment };
};
const extents = new WeakMap<CType, Extent>();
const extentOf = (type: CType): Extent => {
  const found = extents.get(type) ?? (isCompound(type) ? compoundExtent(type.kind, type.fields.map((field) => extentOf(field.type))) : nativeExtent(type.native ?? ""));
  extents.set(type, found);
  return found;
};
// How many words a value of a type is passed as, or none for a type C passes as one scalar.
const wordsOf = (type: CType): number | undefined => isCompound(type) || type.native === "LumoUnit" || type.native === "LumoBlock" ? Math.ceil(extentOf(type).size / wordBytes) : undefined;
const wordNames = (type: CType, name: string): readonly string[] => Array.from({ length: wordsOf(type) ?? 0 }, (_word, index) => `${name}_${index}`);

// The operands that pass a value of a type, the C variable `value` when it is split into words.
const passed = (type: CType, value: string): readonly string[] => wordsOf(type) === undefined ? [value] : wordNames(type, value).map((_name, index) => `LUMO_WORD(${value}, ${index})`);

// The operands that pass a value of the form `type`.
const handedOver = (body: Readonly<Body>, value: Readonly<CValue>, type: CType): readonly string[] => passed(type, wordsOf(type) === undefined ? value.expression : held(body, value).expression);

// A prototype's parameters: the function value or environment it runs in, its evidence, its witnesses, its output and
// Its parameters. Every function takes `self` and its evidence untyped, so any function can be a function value's code
// And functions whose operands match can tail-call each other.
const prototypeParameters = (shape: Readonly<CSignature>, names = true): readonly string[] => {
  const name = (text: string): string => names ? ` ${text}` : "";
  const parameter = (type: CType, index: number): readonly string[] => {
    if (type.native === undefined) { return [`const void *${name(`arg_${index}`)}`]; }
    return wordsOf(type) === undefined ? [`${type.native}${name(`arg_${index}`)}`] : wordNames(type, `arg_${index}`).map((word) => `uint64_t${name(word)}`);
  };
  return [
    `void *${names ? "self" : ""}`,
    `const void *${names ? "evidence" : ""}`,
    ...shape.types.map((_parameter, index) => `const LumoWitness *${name(`type_${index}`)}`),
    ...shape.result.native === undefined ? [`void *${name("output")}`] : [],
    ...shape.parameters.flatMap((type, index) => parameter(type, index)),
  ];
};
// The type of a pointer to a function of form `shape`.
const prototypeOf = (shape: Readonly<CSignature>): string => `${resultC(shape)} (*)(${prototypeParameters(shape, false).join(", ")})`;
// The statements that give a function the parameters it was passed as words back as `arg_` variables.
const joined = (shape: Readonly<CSignature>): readonly string[] => shape.parameters.flatMap((type, index) => {
  const words = wordNames(type, `arg_${index}`);
  return words.length === 0 ? [] : [`${type.native ?? ""} arg_${index}; LUMO_JOIN(arg_${index}, ${words.join(", ")});`];
});
// The definition of a C function `code` of form `shape`, whose body reads its parameters as `arg_` variables.
const definition = (shape: Readonly<CSignature>, code: string, body: string): string => `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${[...joined(shape), body].join(" ")} }`;

export { definition, handedOver, joined, passed, prototypeOf, prototypeParameters };
