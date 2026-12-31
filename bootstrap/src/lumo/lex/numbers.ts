import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { SourceReader } from "#src/lumo/lex/source-reader.ts";
import { isFloatName } from "#src/types/floats.ts";
import { isIntegerName } from "#src/types/integers.ts";

const digits = (reader: SourceReader): string => {
  if (!/[0-9]/u.test(reader.peek())) {throw new LumoSyntaxError(reader.loc(), "expected a digit");}
  let text = reader.take();
  while (/[0-9_]/u.test(reader.peek())) {
    const loc = reader.loc();
    const character = reader.take();
    text += character;
    if (character === "_" && !/[0-9]/u.test(reader.peek())) {
      throw new LumoSyntaxError(loc, "expected a digit after separator");
    }
  }
  return text;
};

const decimalDigits = (reader: SourceReader): string => {
  if (!/[0-9]/u.test(reader.peek())) {throw new LumoSyntaxError(reader.loc(), "expected a digit");}
  let text = "";
  while (/[0-9]/u.test(reader.peek())) {text += reader.take();}
  if (reader.peek() === "_") {throw new LumoSyntaxError(reader.loc(), "separator is not yet specified here");}
  return text;
};

const exponent = (reader: SourceReader): string => {
  if (reader.peek() !== "e") {return "";}
  const marker = reader.take();
  const sign = reader.peek() === "+" || reader.peek() === "-" ? reader.take() : "";
  return marker + sign + decimalDigits(reader);
};

const scanSuffix = (reader: SourceReader, fraction: boolean, power: boolean): string => {
  const loc = reader.loc();
  let suffix = "";
  while (/[\p{XID_Continue}$]/u.test(reader.peek())) {suffix += reader.take();}
  const integer = isIntegerName(suffix);
  if (suffix !== "" && !integer && !isFloatName(suffix)) {
    throw new LumoSyntaxError(loc, "numeric suffix is not yet specified");
  }
  if (integer && (power || fraction)) {throw new LumoSyntaxError(loc, "a real literal cannot have an integer suffix");}
  return suffix;
};

// A "." starts a fraction only before a digit; otherwise it is left for member access (1.max(2)).
const fractionStarts = [".0", ".1", ".2", ".3", ".4", ".5", ".6", ".7", ".8", ".9"];

export interface NumberLiteral {
  readonly kind: "integer" | "real";
  readonly text: string;
  readonly suffix: string;
  readonly loc: Loc;
}

export const scanNumber = (reader: SourceReader): NumberLiteral => {
  const loc = reader.loc();
  const whole = digits(reader);
  const fraction = fractionStarts.some((start) => reader.startsWith(start)) ? reader.take() + decimalDigits(reader) : "";
  const power = exponent(reader);
  const real = fraction !== "" || power !== "";
  const suffix = scanSuffix(reader, fraction !== "", power !== "");
  return { kind: real ? "real" : "integer", text: whole + fraction + power + suffix, suffix, loc };
};
