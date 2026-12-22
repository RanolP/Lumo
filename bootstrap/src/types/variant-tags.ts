// The tag of a Lumo variant: `module#Enum.variant`, then `=` and the value a field-less variant stands for outside the
// Program, when it has one (lumo.typ, 판별값).
interface VariantTag {
  readonly enumName: string;
  readonly variant: string;
  readonly value?: bigint | boolean | string;
}

const shape = /^[^#]*#(?<enumName>[^.=#]+)\.(?<variant>[^.=#]+)(?:=(?<value>.*))?$/su;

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
  const { enumName, variant, value } = groups;
  if (enumName === undefined || variant === undefined) { return undefined; }
  return { enumName, variant, ...value === undefined ? {} : { value: discriminantValue(value) } };
};

/**
 * A variant's tag without its value, so a target can find core's variants by name.
 * @param {string} tag The tag's spelling.
 * @returns {string} The tag up to its value.
 */
const variantPath = (tag: string): string => readVariantTag(tag)?.value === undefined ? tag : tag.slice(0, tag.indexOf("="));

/**
 * What a tag used alone is in JavaScript: the value a field-less variant stands for, or its name. A struct with no fields
 * is the empty object, which only its declaration tells, so a JavaScript target handles it itself.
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
