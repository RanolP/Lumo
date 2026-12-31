import { JavaScriptLayout, primitive } from "#src/target/javascript-layout.ts";
import type { Pattern, SwitchCase, Type } from "#src/lipir/syntax.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import type { SimpleTsNode } from "#src/target/simple-ts-ast.ts";
import { local } from "#src/target/javascript-types.ts";

// How JavaScript tests and binds what a LIPIR pattern matches, and the key a switch of such tests reads.

// The JavaScript spelling of an integer of a type.
type Spell = (value: string, type: string) => string;

// What a pattern is matched against: the value's JavaScript and its type.
interface Subject { readonly value: string; readonly type: Type }
interface Matching { readonly layout: Readonly<JavaScriptLayout>; readonly spell: Spell }
type RecordPattern = Extract<Pattern, { readonly kind: "record" }>;

const tagCondition = (tag: string, { value, type }: Subject, layout: Readonly<JavaScriptLayout>): string => layout.isString(type) ? `${value} === ${JSON.stringify(tag)}` : layout.is(value, tag);

// Item `position` of a record pattern's subject. A variant's tag item is what its test has already told.
const part = ({ value }: Subject, { tag, items }: Readonly<ReturnType<JavaScriptLayout["matched"]>>, { position, layout }: { readonly position: number; readonly layout: Readonly<JavaScriptLayout> }): Subject => ({ value: layout.item(value, tag, position), type: items[position] });

// The test of a record's shape, which its items' tests follow.
const recordShape = ({ tag, length }: { readonly tag: string | undefined; readonly length: number }, { value }: Subject, layout: Readonly<JavaScriptLayout>): string => tag === undefined ? `Array.isArray(${value}) && $ltir_length(${value}, ${length})` : layout.holds(value, tag, length);

const condition = (pattern: Pattern, subject: Subject, matching: Matching): string => {
  const { value } = subject;
  const { layout, spell } = matching;
  switch (pattern.kind) {
    case "bind": { return "true"; }
    case "tag": { return tagCondition(pattern.value, subject, layout); }
    case "int": { return `${value} === ${spell(pattern.value, pattern.type)}`; }
    case "record": {
      const record = layout.matched(subject.type, pattern);
      const items = pattern.items.map((item, position) => record.tag !== undefined && position === 0 ? "" : ` && (${condition(item, part(subject, record, { position, layout }), matching)})`);
      return `${recordShape({ tag: record.tag, length: pattern.items.length }, subject, layout)}${items.join("")}`;
    }
    default: { return pattern satisfies never; }
  }
};

const bindings = (pattern: Pattern, subject: Subject, layout: Readonly<JavaScriptLayout>): readonly string[] => {
  if (pattern.kind === "bind") { return [`const ${local(pattern.name)} = ${subject.value};`]; }
  if (pattern.kind !== "record") { return []; }
  const record = layout.matched(subject.type, pattern);
  return pattern.items.flatMap((item, position) => bindings(item, part(subject, record, { position, layout }), layout));
};

type Test = Extract<SimpleTsNode<never>, { readonly kind: "tagTest" | "raw" }>;
// A test a switch can dispatch on has the key it reads from the subject: the value itself, the name of a variant's
// Object, or the first item of a tuple.
type Keyed = "bare" | "object" | "tuple";
type Arm = SwitchCase & { readonly test: Test; readonly keyed?: Keyed };
interface Key { readonly expression: string; readonly kind: Keyed | "mixedObject" | "mixedTuple" }

const raw = (code: string): { readonly test: Test } => ({ test: { kind: "raw", code, terminates: false } });

const tagArm = (tag: string, subject: Subject, { integer, layout }: { readonly integer: string | undefined; readonly layout: Readonly<JavaScriptLayout> }): { readonly test: Test; readonly keyed?: Keyed } => {
  const { value } = subject;
  if (integer === undefined && layout.isStruct(tag)) { return raw("true"); }
  if (integer === undefined && !layout.isString(subject.type) && !primitive(tag)) {
    return { test: { kind: "tagTest", subject: value, literal: JSON.stringify(JavaScriptLayout.key(tag)), code: layout.is(value, tag) }, keyed: "object" };
  }
  const literal = integer ?? (layout.isString(subject.type) ? JSON.stringify(tag) : layout.value(tag));
  const code = integer === undefined ? `$ltir_tag(${value}, ${literal})` : `${value} === ${literal}`;
  return { test: { kind: "tagTest", subject: value, literal, code }, keyed: "bare" };
};

// A variant's object dispatches on its name when its fields are only bound.
const variantArm = (tag: string, code: string, { pattern, subject, layout }: { readonly pattern: RecordPattern; readonly subject: Subject; readonly layout: Readonly<JavaScriptLayout> }): { readonly test: Test; readonly keyed?: Keyed } => {
  if (layout.isStruct(tag) || pattern.items.slice(1).some((item) => item.kind !== "bind")) { return raw(code); }
  return { test: { kind: "tagTest", subject: subject.value, literal: JSON.stringify(JavaScriptLayout.key(tag)), code }, keyed: "object" };
};

const recordArm = (pattern: RecordPattern, subject: Subject, matching: Matching): { readonly test: Test; readonly keyed?: Keyed } => {
  const { layout, spell } = matching;
  const code = condition(pattern, subject, matching);
  const { tag } = layout.matched(subject.type, pattern);
  if (tag !== undefined) { return variantArm(tag, code, { pattern, subject, layout }); }
  const first = pattern.items.at(0);
  if ((first?.kind !== "tag" && first?.kind !== "int") || pattern.items.slice(1).some((item) => item.kind !== "bind")) { return raw(code); }
  const literal = first.kind === "tag" ? layout.value(first.value) : spell(first.value, first.type);
  return { test: { kind: "tagTest", subject: subject.value, literal, code }, keyed: "tuple" };
};

const switchTest = (pattern: Pattern, subject: Subject, matching: Matching & { readonly integer: string | undefined }): { readonly test: Test; readonly keyed?: Keyed } => {
  if (pattern.kind === "tag") { return tagArm(pattern.value, subject, matching); }
  if (pattern.kind === "record") { return recordArm(pattern, subject, matching); }
  const code = condition(pattern, subject, matching);
  if (pattern.kind !== "int") { return raw(code); }
  return { test: { kind: "tagTest", subject: subject.value, literal: matching.spell(pattern.value, pattern.type), code }, keyed: "bare" };
};

const duplicateRecordLiteral = (arms: readonly Arm[]): boolean => {
  const literals = arms.flatMap(({ test }) => test.kind === "tagTest" ? [test.literal] : []);
  const groups = Map.groupBy(literals, (literal) => literal);
  return arms.some(({ pattern, test }) => pattern.kind === "record" && test.kind === "tagTest" && (groups.get(test.literal)?.length ?? 0) > 1);
};

const keyExpression = (subject: string, kind: Key["kind"]): string => {
  switch (kind) {
    case "bare": { return subject; }
    case "tuple": { return `${subject}[0]`; }
    case "object": { return `$ltir_key(${subject})`; }
    case "mixedObject": { return `typeof ${subject} === "object" ? $ltir_key(${subject}) : ${subject}`; }
    case "mixedTuple": { return `typeof ${subject} === "string" ? ${subject} : ${subject}[0]`; }
    default: { return kind satisfies never; }
  }
};

// The name of the variant whose object a subject is. An engine reads a property it knows the place of faster than it lists
// An object's keys, unless there are many to read. No method has the name of a variant, but a property every object
// Inherits may.
const mostRead = 4;
const variantKey = (arms: readonly Arm[], subject: string, annotate: Annotation): string => {
  const names = [...new Set(arms.flatMap(({ test }) => test.kind === "tagTest" ? [test.literal] : []))];
  if (names.length > mostRead || names.some((name) => String(JSON.parse(name)) in Object.prototype)) { return keyExpression(subject, "object"); }
  const read = `(${subject}${annotate(() => " as unknown as Readonly<Record<string, unknown>>")})`;
  return `${names.map((name) => `${read}[${name}] !== undefined ? ${name} : `).join("")}undefined`;
};

// A switch whose tagged arms read records of one kind.
const recordKey = (record: "object" | "tuple", arms: readonly Arm[], subject: string): Key => {
  // Only records reach the arms when every arm tests one; a default or a bare arm may see a variant alone.
  if (arms.every(({ keyed }) => keyed === record)) { return { expression: keyExpression(subject, record), kind: record }; }
  const kind = record === "object" ? "mixedObject" : "mixedTuple";
  return { expression: keyExpression(subject, kind), kind };
};

// The key all of a switch's tagged arms read. A variant alone reads the value, and mixes with either record: a
// Variant's object reads its name, and a tuple its first item.
const switchKey = (arms: readonly Arm[], subject: string): Key | undefined => {
  const tested = arms.at(-1)?.pattern.kind === "bind" ? arms.slice(0, -1) : arms;
  if (tested.some(({ test }) => test.kind !== "tagTest")) { return undefined; }
  const records = new Set(tested.flatMap(({ keyed }) => keyed === "object" || keyed === "tuple" ? [keyed] : []));
  if (records.size === 0) { return { expression: subject, kind: "bare" }; }
  if (records.size > 1 || duplicateRecordLiteral(tested)) { return undefined; }
  const [record] = records;
  return recordKey(record, arms, subject);
};

const keyAnnotation = (key: Key | undefined, type: string): string => {
  if (key === undefined || type === "" || key.kind === "object" || key.kind === "mixedObject") { return ""; }
  if (key.kind === "bare") { return ` as ${type}`; }
  return key.kind === "tuple" ? ` as ${type}[0]` : ` as Extract<${type}, string> | Exclude<${type}, string>[0]`;
};

export type { Arm, Key, Matching, Spell, Subject };
export { bindings, keyAnnotation, switchKey, switchTest, variantKey };
