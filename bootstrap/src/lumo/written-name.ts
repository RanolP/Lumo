import type { EffectReference, Type } from "#src/syntax.ts";

// The name a program wrote a global as: the last of an LTIR name's length-prefixed segments.
const lastSegment = (segments: string): string => {
  const digits = /^\d*/u.exec(segments)?.[0] ?? "";
  const end = digits.length + Number(digits);
  return digits !== "" && end < segments.length ? lastSegment(segments.slice(end)) : segments.slice(digits.length);
};
const writtenName = (name: string): string => name.startsWith("_L") ? lastSegment(name.slice("_L".length)) : name;
// An LTIR type as a program writes it, for an error; what has no short form is `_`.
const writtenType = (type: Type): string => {
  if (type.kind === "tuple") { return `(${type.items.map((item) => writtenType(item)).join(", ")})`; }
  if (type.kind !== "name") { return "_"; }
  return type.args.length === 0 ? writtenName(type.name) : `${writtenName(type.name)}[${type.args.map((item) => writtenType(item)).join(", ")}]`;
};
// A cap instance as a program writes it: `Raise[Bad]`.
const writtenInstance = ({ capability, args = [] }: Pick<EffectReference, "capability" | "args">): string => args.length === 0 ? writtenName(capability) : `${writtenName(capability)}[${args.map((type) => writtenType(type)).join(", ")}]`;

export { writtenInstance, writtenName, writtenType };
