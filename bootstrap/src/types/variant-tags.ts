// The tag of a Lumo variant: `module#Enum.variant`, then, for a field-less variant of an enum without fields, `=` and
// The value its enum writes for it, or `~` and its number when the enum writes none (lumo.typ, 판별값). Only a written
// Value is what the variant stands for outside the program; the number is C's alone.
interface VariantTag {
  readonly enumName: string;
  readonly variant: string;
  readonly value?: bigint | boolean | string;
}

const shape = /^[^#]*#(?<enumName>[^.=~#]+)\.(?<variant>[^.=~#]+)(?:(?<mark>[=~])(?<value>.*))?$/su;

const discriminantValue = (written: string): bigint | boolean | string => {
  if (written === "false" || written === "true") { return written === "true"; }
  return written.startsWith('"') ? String(JSON.parse(written)) : BigInt(written);
};

/**
 * Reads a tag as a variant's.
 * @param {string} tag The tag's spelling.
 * @returns {VariantTag | undefined} The variant, or undefined for a tag no enum declares, as of a handwritten `ok`.
 */
const readVariantTag = (tag: string): VariantTag | undefined => {
  const groups: Readonly<Partial<Record<string, string>>> = shape.exec(tag)?.groups ?? {};
  const { enumName, variant, mark, value } = groups;
  if (enumName === undefined || variant === undefined) { return undefined; }
  return { enumName, variant, ...mark !== "=" || value === undefined ? {} : { value: discriminantValue(value) } };
};

/**
 * A variant's tag without its value, so a target can find core's variants by name.
 * @param {string} tag The tag's spelling.
 * @returns {string} The tag up to its value.
 */
const variantPath = (tag: string): string => {
  const value = shape.exec(tag)?.groups?.value;
  return value === undefined ? tag : tag.slice(0, tag.length - value.length - 1);
};

/**
 * The value of a tag that is a primitive in JavaScript: the value its enum writes, or a handwritten tag's own spelling. A
 * variant of an enum that writes none is an object, which the JavaScript target builds.
 * @param {string} tag The tag's spelling.
 * @returns {string | number | boolean} The value.
 */
const unitValue = (tag: string): string | number | boolean => {
  const read = readVariantTag(tag);
  if (read === undefined) { return tag; }
  return typeof read.value === "bigint" ? Number(read.value) : read.value ?? read.variant;
};

export type { VariantTag };
export { readVariantTag, unitValue, variantPath };
