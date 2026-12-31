import type { KeyedType, LipirFunction } from "#src/lipir/syntax.ts";

/**
 * The caps a function requires of whoever calls it, by evidence key: the entries of its evidence record, then the ones it
 * takes as parameters.
 * @param {LipirFunction} item The function.
 * @returns {readonly KeyedType[]} The caps.
 */
export const requirements = ({ evidence, parameters }: Readonly<LipirFunction>): readonly KeyedType[] => [
  ...evidence.type.kind === "keyed" ? evidence.type.entries : [],
  ...parameters.flatMap(({ key, type }) => key === undefined ? [] : [{ key, type }]),
];
