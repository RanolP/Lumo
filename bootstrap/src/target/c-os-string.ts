import type { CField, CSignature, CType } from "#src/target/c-types.ts";
import { caseTag, memberOf } from "#src/target/c-program.ts";
import type { CProgram } from "#src/target/c-program.ts";
import { returnC } from "#src/target/c-types.ts";

// Std.os's OsString as the program lays it out: a record of its form, which is a String, or the Bytes of what is not UTF-8.
interface Layout { readonly form: CType; readonly text: CField; readonly raw: CField }
const layoutOf = (type: Readonly<CType>): Layout => {
  const form = type.fields.at(1)?.type;
  const [text, raw] = ["Form.text", "Form.raw"].map((suffix) => form === undefined ? undefined : memberOf(form, suffix));
  if (form === undefined || text === undefined || raw === undefined) {throw new Error(`internal error: ${type.key} is not an OsString`);}
  return { form, text, raw };
};

/**
 * Returns the OsString the runtime gives.
 * @param {CProgram} program The program.
 * @param {CSignature} shape The C form of the operation that returns it.
 * @param {string} given A C expression of the runtime's LumoOsString.
 * @returns {string} The C statements.
 */
const returnOsString = (program: Readonly<CProgram>, shape: Readonly<CSignature>, given: string): string => {
  const { form, text, raw } = layoutOf(shape.result);
  return `LumoOsString given = ${given}; ${shape.result.native} result = {0}; result.field_0 = ${program.types.tag("std.os#OsString.OsString")};
  if (given.text != NULL) { result.field_1.${text.name}.field_0 = ${caseTag(program, form, "Form.text")}; result.field_1.${text.name}.field_1 = given.text; }
  else {
    result.field_1.${raw.name}.field_0 = ${caseTag(program, form, "Form.raw")};
    result.field_1.${raw.name}.field_1.field_0 = ${program.types.tag("core#Bytes.Bytes")};
    result.field_1.${raw.name}.field_1.field_1 = given.bytes; result.field_1.${raw.name}.field_1.field_2 = 0; result.field_1.${raw.name}.field_1.field_3 = given.bytes->claimed;
  }
  ${returnC(shape, "result")}`;
};

/**
 * Reads the bytes of an OsString into `bytes` and `length`, which live as long as the reference `held`.
 * @param {CProgram} program The program.
 * @param {CType} type The OsString's C type.
 * @param {string} value A C variable that holds it.
 * @returns {string} The C statements.
 */
const readOsString = (program: Readonly<CProgram>, type: Readonly<CType>, value: string): string => {
  const { form, text, raw } = layoutOf(type);
  return `const char *bytes; size_t length; void *held;
  if (*(const int *)&${value}.field_1 == ${caseTag(program, form, "Form.text")}) { LumoString *text = ${value}.field_1.${text.name}.field_1; bytes = text->bytes; length = text->length; held = text; }
  else { LumoRegion *region = ${value}.field_1.${raw.name}.field_1.field_1; bytes = (const char *)(region + 1) + ${value}.field_1.${raw.name}.field_1.field_2; length = ${value}.field_1.${raw.name}.field_1.field_3; held = region; }`;
};

export { readOsString, returnOsString };
