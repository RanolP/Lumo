import type { CSignature, CType } from "#src/target/c-types.ts";
import { prototypeParameters, resultC } from "#src/target/c-types.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { generic } from "#src/target/c-values.ts";
import { substitute } from "#src/lipir/types.ts";

// The C forms a LIPIR type can take, and when two of them stand for each other without conversion.

const prototypeOf = (shape: Readonly<CSignature>): string => `${resultC(shape)} (*)(${prototypeParameters(shape, false).join(", ")})`;

// Bytes of types with type parameters in them stand for each other when the types match up to the parameters' names.
const sameBytes = (one: Readonly<CType>, other: Readonly<CType>): boolean => one.key.replaceAll(/var [^,()| ]+/gu, "var") === other.key.replaceAll(/var [^,()| ]+/gu, "var");

// A record of evidence a callee reads in the layout `callee` gives, handed the record `caller` gives: it reads each of its
// Entries at the slot the caller's record keeps that entry in, so a record whose entries sit in other slots is rebuilt.
const evidenceFits = (callee: Readonly<CType>, caller: Readonly<CType>): boolean => {
  if (callee.key === caller.key || callee.kind !== "keyed" || caller.kind !== "keyed") {return true;}
  return callee.fields.every((field) => caller.fields.find(({ key }) => key === field.key)?.name === field.name);
};

// Two forms are the same when their prototypes are, down to the forms of the function values they take and return:
// Values of native types the prototypes already match, bytes match by `sameBytes`, and function values by their forms.
// `left` is the form a function is defined in and `right` the one it is called in, so the evidence `right` hands must
// Fit what `left` reads; a function value taken as an operand is called the other way round.
const sameForm = (left: Readonly<CSignature>, right: Readonly<CSignature>): boolean => {
  if (prototypeOf(left) !== prototypeOf(right) || left.types.length !== right.types.length || !evidenceFits(left.evidence, right.evidence)) {return false;}
  const pairs = [[left.result, right.result], ...left.parameters.map((type, index) => [right.parameters[index], type] as const)] as const;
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

// A function value type whose first type parameters are fixed at `args`, as a cap's are in an instance of it. A call still
// Passes their witnesses, but the types it takes no longer name them.
const fixedAt = (type: Readonly<CType>, args: readonly Type[]): CType => {
  const { signature } = type;
  if (signature === undefined || args.length === 0) {return type;}
  const by = binding(signature.types, args);
  return { ...type, signature: { ...instantiatedShape(signature, by), types: signature.types.map((name) => by.has(name) ? "" : name) } };
};

export { binding, evidenceFits, fixedAt, instantiatedShape, prototypeOf, sameBytes, sameForm };
