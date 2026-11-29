export const integerLiteral = (text: string): string => {
  if (text === "-9223372036854775808") {return "(-INT64_C(9223372036854775807) - 1)";}
  return text.startsWith("-") ? `(-INT64_C(${text.slice(1)}))` : `UINT64_C(${text})`;
};
