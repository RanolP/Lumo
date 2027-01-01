import { claim } from "#runtime/arrays.ts";

// Std.os's OsString as the program holds it: its String, or its bytes when they are not UTF-8.
interface OsString { readonly $form: { readonly text: { readonly 0: string } } | { readonly raw: { readonly 0: Uint8Array } } }

// The String bytes spell in UTF-8, or undefined when they are not UTF-8: decoding would then replace some of them.
const textOf = (bytes: readonly number[]): string | undefined => {
  const given = Buffer.from(bytes);
  const text = given.toString("utf8");
  return Buffer.from(text, "utf8").equals(given) ? text : undefined;
};

// The OsString of bytes the system gave.
const osString = (bytes: readonly number[]): OsString => {
  const text = textOf(bytes);
  if (text !== undefined) { return { $form: { text: { 0: text } } }; }
  return { $form: { raw: { 0: claim(Uint8Array.from(bytes)) } } };
};

// The bytes to give the system for an OsString of the program.
const osBytes = ({ $form: form }: OsString): readonly number[] => {
  if ("text" in form) { return [...Buffer.from(form.text[0], "utf8")]; }
  return [...form.raw[0]];
};

export { osBytes, osString, textOf };
export type { OsString };
