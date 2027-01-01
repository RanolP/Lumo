import type { CProgram } from "#src/target/c-program.ts";
import type { CType } from "#src/target/c-types.ts";
import { alternatives } from "#src/lipir/subtype.ts";

// The types a few bits tell the values of apart: their values numbered from 0, which an array packs (c-slots.ts).
interface Numbered {
  // How many values there are.
  readonly count: number;
  // The number of the value in a C place.
  readonly number: (place: string) => string;
  // The statements that put the value of a number there.
  readonly put: (place: string, number: string) => string;
}
interface Part extends Numbered { readonly name: string; readonly tag: string | undefined }
// A record's field, whose number counts as many as the numbers of the fields after it together.
interface Digit extends Part { readonly weight: number }
// A sum's case, whose numbers start at `from`.
interface Case extends Part { readonly from: number }

// A field or a case, whose values may be too many to number.
interface Tried { readonly name: string; readonly tag: string | undefined; readonly values: Numbered | undefined }

// The most values four bits tell apart. A slot of more bits would cross bytes or save nothing.
const most = 16;

const one = (put: (place: string) => string): Numbered => ({ count: 1, number: () => "0", put });
const sumOf = (counts: readonly number[]): number => counts.reduce((sum, count) => sum + count, 0);
const productOf = (counts: readonly number[]): number => counts.reduce((product, count) => product * count, 1);

// The C numbers of a type whose values are tags, in order.
const tagsOf = (program: Readonly<CProgram>, type: CType): readonly number[] => {
  const items = type.source.kind === "tag" || type.source.kind === "union" ? alternatives(program.types.declared, type.source) : [];
  const tags = items.flatMap((item) => item.kind === "tag" ? [program.types.tag(item.value)] : []);
  return tags.length === items.length ? tags.toSorted((left, right) => left - right) : [];
};

const tagNumbers = (program: Readonly<CProgram>, type: CType): Numbered | undefined => {
  const tags = tagsOf(program, type);
  const [first, ...rest] = tags;
  if (tags.length === 0 || tags.length > most) { return undefined; }
  if (rest.length === 0) { return one((place) => `${place} = ${first};`); }
  if (rest.every((tag, at) => tag === first + at + 1)) {
    return { count: tags.length, number: (place) => `((unsigned)(${place} - (${first})))`, put: (place, number) => `${place} = (int)(${number}) + (${first});` };
  }
  const number = (place: string): string => `(${rest.map((tag, at) => `${place} == ${tag} ? ${at + 1}u : `).join("")}0u)`;
  return { count: tags.length, number, put: (place, value) => `${place} = ((const int[]){${tags.join(", ")}})[${value}];` };
};

// A record's value is one of each of its fields', so their numbers are its digits.
const recordNumbers = (fields: readonly Part[]): Numbered => {
  const digits: readonly Digit[] = fields.map((field, at) => ({ ...field, weight: productOf(fields.slice(at + 1).map(({ count }) => count)) }));
  return {
    count: productOf(fields.map(({ count }) => count)),
    number: (place) => `(${digits.map((digit) => `${digit.number(`${place}.${digit.name}`)} * ${digit.weight}`).join(" + ")})`,
    put: (place, number) => digits.map((digit) => digit.put(`${place}.${digit.name}`, `(${number}) / ${digit.weight} % ${digit.count}`)).join(" "),
  };
};

// A sum's value is one of one of its cases', whose numbers follow those of the cases before.
const sumNumbers = (program: Readonly<CProgram>, fields: readonly Part[]): Numbered => {
  const cases: readonly Case[] = fields.map((field, at) => ({ ...field, from: sumOf(fields.slice(0, at).map(({ count }) => count)) }));
  const numberIn = (place: string, each: Case): string => `${each.from} + ${each.number(`${place}.${each.name}`)}`;
  const number = (place: string): string => cases.map((each, at) => at === cases.length - 1 ? numberIn(place, each) : `*(const int *)&${place} == ${program.types.tag(each.tag ?? "")} ? ${numberIn(place, each)} : `).join("");
  const put = (place: string, value: string): string => cases.map((each, at) => {
    const code = `{ ${each.put(`${place}.${each.name}`, `((${value}) - ${each.from})`)} }`;
    return at === cases.length - 1 ? code : `if ((${value}) < ${each.from + each.count}) ${code} else `;
  }).join("");
  return { count: sumOf(fields.map(({ count }) => count)), number: (place) => `(${number(place)})`, put };
};

/**
 * The values of a type, numbered, when a few bits tell them apart.
 * @param {CProgram} program The program.
 * @param {CType} type The type, which has a C type.
 * @returns {Numbered | undefined} The numbering, or undefined for a type of more values.
 */
const numbered = (program: Readonly<CProgram>, type: CType): Numbered | undefined => {
  if (type.native === "LumoUnit") { return one(() => ""); }
  if (type.kind === "plain") { return tagNumbers(program, type); }
  if (type.kind !== "record" && type.kind !== "sum") { return undefined; }
  const parts = type.fields.map(({ name, tag, type: part }): Tried => ({ name, tag, values: numbered(program, part) }));
  const known = parts.flatMap(({ name, tag, values }): readonly Part[] => values === undefined ? [] : [{ ...values, name, tag }]);
  const whole = type.kind === "record" ? recordNumbers(known) : sumNumbers(program, known);
  return known.length < parts.length || whole.count > most ? undefined : whole;
};

export { numbered };
export type { Numbered };
