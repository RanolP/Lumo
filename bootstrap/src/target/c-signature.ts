import type { CSignature } from "#src/target/c-types.ts";

export const signatureArguments = (shape: CSignature, self: string, names = true): readonly string[] => [
  `const ${shape.evidence} *${names ? "evidence" : ""}`,
  ...shape.types.map((_parameter, index) => `const LumoWitness *${names ? `type_${index}` : ""}`),
  `${self}${names ? " self" : ""}`,
  `const LumoBoundary *${names ? "boundary" : ""}`,
  ...shape.result.native === undefined ? [`void *${names ? "output" : ""}`] : [],
  ...shape.parameters.map((type, index) => type.native === undefined ? `const void *${names ? `arg_${index}` : ""}` : `${type.native}${names ? ` arg_${index}` : ""}`),
];
export const resultC = (shape: CSignature): string => shape.result.native ?? "void";

