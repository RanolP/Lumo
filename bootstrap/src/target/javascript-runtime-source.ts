import { arraySource, byteSource, textSource } from "#runtime/arrays.ts";
import { runtimeOverlays, runtimeTypeDeclarations } from "#src/target/javascript-runtime-annotations.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import { arithmeticSource } from "#runtime/arithmetic.ts";
import { conversionRuntime } from "#runtime/convert.ts";
import { floatSource } from "#runtime/float.ts";
import { integerRuntime } from "#runtime/io.ts";

interface Factories { readonly types: string; readonly arithmetic: string; readonly integer: string; readonly conversion: string; readonly array: string; readonly bytes: string; readonly text: string; readonly float: string }

type Overlay = Readonly<Record<number, string>>;

const offsetAt = (offsets: readonly number[], index: number): number => {
  const value = offsets.at(index);
  if (value === undefined) { throw new Error("JavaScript runtime annotations are out of date"); }
  return value;
};

// Node's Function#toString retains executable source after type stripping. Insert type syntax into its whitespace gaps.
const restore = (source: string, patches: Overlay): string => {
  const offsets = [...source.matchAll(/\S/gu)].map(({ index }: { readonly index?: number }) => index ?? 0);
  let cursor = 0;
  let text = "";
  for (const [offset, annotation] of Object.entries(patches)) {
    const previous = offsetAt(offsets, Number(offset) - 1);
    text += `${source.slice(cursor, previous + 1)}${annotation}`;
    cursor = offsetAt(offsets, Number(offset));
  }
  return `${text}${source.slice(cursor)}`;
};

const runtimeSource = (annotate: Annotation): Factories => {
  const integer = integerRuntime.toString();
  const conversion = conversionRuntime.toString();
  const typed = (source: string, name: "array" | "bytes" | "text"): string => annotate(() => restore(source, runtimeOverlays[name])) || source;
  return {
    types: annotate(() => runtimeTypeDeclarations),
    arithmetic: annotate(() => restore(arithmeticSource, runtimeOverlays.arithmetic)) || arithmeticSource,
    integer: annotate(() => restore(integer, runtimeOverlays.integer)) || integer,
    conversion: annotate(() => restore(conversion, runtimeOverlays.conversion)) || conversion,
    array: typed(arraySource, "array"),
    bytes: typed(byteSource, "bytes"),
    text: typed(textSource, "text"),
    float: annotate(() => restore(floatSource, runtimeOverlays.float)) || floatSource,
  };
};

export { runtimeSource };
