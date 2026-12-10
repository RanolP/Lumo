import type { CSignature, CType } from "#src/target/c-types.ts";
import { prototypeParameters, resultC } from "#src/target/c-types.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { generic } from "#src/target/c-values.ts";
import { substitute } from "#src/lipir/types.ts";

// The C forms a LIPIR type can take, and when two of them stand for each other without conversion.

const prototypeOf = (shape: Readonly<CSignature>): string => `${resultC(shape)} (*)(${prototypeParameters(shape, false).join(", ")})`;

// Bytes of types with type parameters in them stand for each other when the types match up to the parameters' names.
const sameBytes = (one: Readonly<CType>, other: Readonly<CType>): boolean => one.key.replaceAll(/var [^,()| ]+/gu, "var") === other.key.replaceAll(/var [^,()| ]+/gu, "var");

// Two forms are the same when their prototypes are, down to the forms of the function values they take and return:
// Values of native types the prototypes already match, bytes match by `sameBytes`, and function values by their forms.
const sameForm = (left: Readonly<CSignature>, right: Readonly<CSignature>): boolean => {
  if (prototypeOf(left) !== prototypeOf(right) || left.types.length !== right.types.length) {return false;}
  const pairs = [[left.result, right.result], ...left.parameters.map((type, index) => [type, right.parameters[index]] as const)] as const;
  return pairs.every(([one, other]) => one.signature !== undefined && other.signature !== undefined ? sameForm(one.signature, other.signature) : !generic(one) || sameBytes(one, other));
};

// The type arguments a call or a function value fixes its type parameters at, by name.
const binding = (names: readonly string[], args: readonly Type[]): ReadonlyMap<string, Type> => new Map(names.slice(0, args.length).map((name, index) => [name, args[index]] as const));

// A form at type arguments: the sources of its parts name the types they are fixed at.
const instantiated = (type: Readonly<CType>, by: Readonly<ReadonlyMap<string, Type>>): CType => by.size === 0 ? type : {
  ...type,
  source: substitute(type.source, by),
  fields: type.fields.map((field) => ({ ...field, type: instantiated(field.type, by) })),
  ...type.signature !== undefined && { signature: { ...type.signature, evidence: instantiated(type.signature.evidence, by), parameters: type.signature.parameters.map((part) => instantiated(part, by)), result: instantiated(type.signature.result, by) } },
};
const instantiatedShape = (shape: Readonly<CSignature>, by: Readonly<ReadonlyMap<string, Type>>): CSignature => ({ ...shape, evidence: instantiated(shape.evidence, by), parameters: shape.parameters.map((type) => instantiated(type, by)), result: instantiated(shape.result, by) });

export { binding, instantiatedShape, prototypeOf, sameBytes, sameForm };
