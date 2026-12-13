// Generates src/tables.lumo from the Unicode Character Database, as unicode-rs's scripts/unicode.py and ucd-generate do:
// It pins one Unicode version, downloads the UCD files it reads into .ucd/<version>/ (kept out of git) once, and writes
// Each property as the sorted, merged code point ranges it holds. Before writing, it reads the ranges back out of the
// Lumo text it made and checks every code point from 0 to 0x10FFFF against the parsed UCD data.
// Run it as `node scripts/generate.ts`; `--check` fails instead of writing when the committed file differs.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const unicodeVersion = "18.0.0";
const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const cache = `${packageRoot}.ucd/${unicodeVersion}/`;
const output = `${packageRoot}src/tables.lumo`;
const codePoints = 0x11_00_00;

// Each property the package offers: its Lumo function, its UCD name, and the file that lists it.
const properties = [
  { fn: "pattern_white_space", name: "Pattern_White_Space", file: "PropList.txt" },
  { fn: "xid_continue", name: "XID_Continue", file: "DerivedCoreProperties.txt" },
  { fn: "xid_start", name: "XID_Start", file: "DerivedCoreProperties.txt" },
] as const;

type Range = readonly [number, number];

const ucdFile = async (file: string): Promise<string> => {
  const local = `${cache}${file}`;
  if (!existsSync(local)) {
    const url = `https://www.unicode.org/Public/${unicodeVersion}/ucd/${file}`;
    const response = await fetch(url);
    if (!response.ok) { throw new Error(`${url}: HTTP ${response.status}`); }
    await mkdir(cache, { recursive: true });
    await writeFile(local, await response.text());
  }
  return readFile(local, "utf8");
};

// The code points a UCD property file gives the property: lines `XXXX..YYYY ; Name # comment` or `XXXX ; Name`.
const membership = (text: string, name: string): Uint8Array => {
  const member = new Uint8Array(codePoints);
  for (const line of text.split("\n")) {
    const match = /^([\dA-F]{4,6})(?:\.\.([\dA-F]{4,6}))?\s*;\s*(\w+)\s*(?:#|$)/u.exec(line);
    if (match?.[3] !== name) { continue; }
    const low = Number.parseInt(match[1] ?? "", 16);
    const high = Number.parseInt(match[2] ?? match[1] ?? "", 16);
    member.fill(1, low, high + 1);
  }
  return member;
};

const rangesOf = (member: Uint8Array): readonly Range[] => {
  const ranges: Range[] = [];
  for (let low = 0; low < codePoints; low += 1) {
    if (member[low] === 1) {
      let high = low;
      while (high + 1 < codePoints && member[high + 1] === 1) { high += 1; }
      ranges.push([low, high]);
      low = high;
    }
  }
  return ranges;
};

const hex = (value: number): string => value.toString(16).toUpperCase().padStart(4, "0");
const perLine = 8;
// The bootstrap compiler recurses once per element of a literal, and a few hundred overflow its stack, so a table is
// Joined from chunks this long.
const perChunk = 32;

const elements = (ranges: readonly Range[]): string[] => {
  const lines: string[] = [];
  for (let index = 0; index < ranges.length; index += perLine) {
    lines.push(`  ${ranges.slice(index, index + perLine).map(([low, high]) => `(${low}, ${high})`).join(", ")},`);
  }
  return lines;
};

const table = (fn: string, name: string, file: string, ranges: readonly Range[]): string => {
  const chunks: string[] = [];
  for (let index = 0; index < ranges.length; index += perChunk) {
    chunks.push(["", `fn ${fn}_${chunks.length}(): Vec[(u32, u32)] = Vec[(u32, u32)]#{`, ...elements(ranges.slice(index, index + perChunk)), "}"].join("\n"));
  }
  const count = ranges.reduce((sum, [low, high]) => sum + high - low + 1, 0);
  const parts = chunks.map((_, index) => `${fn}_${index}()`);
  const lines: string[] = [];
  for (let index = 0; index < parts.length; index += perLine) { lines.push(`  ${parts.slice(index, index + perLine).join(", ")},`); }
  return [
    `// ${name} (${file}): ${ranges.length} ranges, ${count} code points, U+${hex(ranges[0]?.[0] ?? 0)} to U+${hex(ranges.at(-1)?.[1] ?? 0)}.`,
    `fn ${fn}(): Vec[(u32, u32)] = joined(Vec[Vec[(u32, u32)]]#{`,
    ...lines,
    "})",
    ...chunks,
  ].join("\n");
};

// The ranges of fn in Lumo text this script made: its chunks' ranges in the order fn joins them.
const readBack = (text: string, fn: string): readonly Range[] => {
  const start = text.indexOf(`fn ${fn}(): `);
  const parts = text.slice(start, text.indexOf("\n})", start));
  return [...parts.matchAll(/(\w+)\(\)/gu)].slice(1).flatMap((part) => {
    const at = text.indexOf(`fn ${part[1]}(): `);
    const body = text.slice(text.indexOf("#{", at), text.indexOf("\n}", at));
    return [...body.matchAll(/\((\d+), (\d+)\)/gu)].map((match): Range => [Number(match[1]), Number(match[2])]);
  });
};

const verify = (fn: string, member: Uint8Array, ranges: readonly Range[]): number => {
  const replayed = new Uint8Array(codePoints);
  let previous = -2;
  for (const [low, high] of ranges) {
    if (low <= previous + 1 || high < low || high >= codePoints) { throw new Error(`${fn}: range (${low}, ${high}) is not sorted, merged and in 0..0x10FFFF`); }
    replayed.fill(1, low, high + 1);
    previous = high;
  }
  for (let point = 0; point < codePoints; point += 1) {
    if (replayed[point] !== member[point]) { throw new Error(`${fn}: U+${hex(point)} is ${replayed[point] === 1 ? "in" : "not in"} the table but ${member[point] === 1 ? "in" : "not in"} the UCD`); }
  }
  return codePoints;
};

const generated = [
  `// Generated by scripts/generate.ts from the Unicode Character Database ${unicodeVersion}. Do not edit.`,
  `// Each table holds a property's code points as inclusive ranges, ascending, with no two ranges touching. A table joins`,
  `// Chunks of ${perChunk} ranges: the bootstrap compiler recurses once per element of a literal.`,
  "",
  `fn unicode_version(): String = "${unicodeVersion}"`,
];
const members = new Map<string, Uint8Array>();
for (const { fn, name, file } of properties) {
  // One file at a time keeps the downloads in a fixed order.
  // eslint-disable-next-line no-await-in-loop
  const member = membership(await ucdFile(file), name);
  const ranges = rangesOf(member);
  if (ranges.length === 0) { throw new Error(`${file} lists no code point as ${name}`); }
  members.set(fn, member);
  generated.push("", table(fn, name, file, ranges));
}
// Known members and non-members, so a parse that drops lines fails here rather than in a lexer.
const known: readonly (readonly [string, number, boolean])[] = [
  ["xid_start", 0x41, true], ["xid_start", 0xAC_00, true], ["xid_start", 0x2_00_00, true], ["xid_start", 0x30, false], ["xid_start", 0x5F, false],
  ["xid_continue", 0x30, true], ["xid_continue", 0x5F, true], ["xid_continue", 0xE0_100, true], ["xid_continue", 0x20_AC, false],
  ["pattern_white_space", 0x20, true], ["pattern_white_space", 0x20_28, true], ["pattern_white_space", 0xA0, false],
];
for (const [fn, point, expected] of known) {
  if ((members.get(fn)?.[point] === 1) !== expected) { throw new Error(`${fn}: U+${hex(point)} should ${expected ? "" : "not "}be in the table`); }
}
const text = `${generated.join("\n")}\n`;
for (const { fn, name } of properties) {
  const ranges = readBack(text, fn);
  const checked = verify(fn, members.get(fn) ?? new Uint8Array(codePoints), ranges);
  console.log(`${name}: ${ranges.length} ranges, ${checked} code points verified against UCD ${unicodeVersion}`);
}
if (process.argv.includes("--check")) {
  const committed = existsSync(output) ? await readFile(output, "utf8") : "";
  if (committed !== text) { throw new Error(`${output} differs from what UCD ${unicodeVersion} generates; run node scripts/generate.ts`); }
  console.log(`${output} matches byte for byte`);
} else {
  await writeFile(output, text);
  console.log(`wrote ${output}`);
}
