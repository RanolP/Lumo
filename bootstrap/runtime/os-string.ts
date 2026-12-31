import type { Region } from "#runtime/layout.ts";
import { read } from "#runtime/layout.ts";

// Core's Bytes, which a program where usize is 64 bits measures in bigints.
interface Bytes { readonly $region: Region; readonly $start: number | bigint; readonly $len: number | bigint }
// Std.os's OsString as the program holds it: its String, or its bytes when they are not UTF-8.
interface OsString { readonly $form: { readonly text: { readonly 0: string } } | { readonly raw: { readonly 0: Bytes } } }

// The String bytes spell in UTF-8, or undefined when they are not UTF-8: decoding would then replace some of them.
const textOf = (bytes: readonly number[]): string | undefined => {
  const given = Buffer.from(bytes);
  const text = given.toString("utf8");
  return Buffer.from(text, "utf8").equals(given) ? text : undefined;
};

// The OsString of bytes the system gave, for a program where usize is 64 bits or not.
const osString = (bytes: readonly number[], wide: boolean): OsString => {
  const text = textOf(bytes);
  if (text !== undefined) { return { $form: { text: { 0: text } } }; }
  const origin = 0n;
  const [start, length] = wide ? [origin, BigInt(bytes.length)] : [0, bytes.length];
  return { $form: { raw: { 0: { $region: { store: { bytes: Uint8Array.from(bytes), claimed: bytes.length }, diff: undefined }, $start: start, $len: length } } } };
};

// The bytes to give the system for an OsString of the program.
const osBytes = ({ $form: form }: OsString): readonly number[] => {
  if ("text" in form) { return [...Buffer.from(form.text[0], "utf8")]; }
  const { raw: { 0: { $region: region, $start: start, $len: length } } } = form;
  return Array.from(read(region, Number(start), Number(length)), Number);
};

export { osBytes, osString, textOf };
export type { OsString };
