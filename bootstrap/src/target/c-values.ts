import type { CEmission, CValue } from "#src/target/c-block.ts";
import type { CType } from "#src/target/c-types.ts";
import { propagate } from "#src/target/c-block.ts";

const genericWitness = (type: CType, { scope }: Readonly<CEmission>): string => {
  const found = type.source.kind === "name" ? scope.witnesses.get(type.source.name) : undefined;
  if (found === undefined) {throw new Error(`internal error: missing witness for ${type.key}`);}
  return found;
};
export const witness = (type: CType, { scope, out }: Readonly<CEmission>): string => {
  if (type.witness !== undefined) {return type.witness;}
  if (type.kind === "generic") {return genericWitness(type, { scope, out });}
  const children = type.fields.map((member) => `{${witness(member.type, { scope, out })}, 0, ${member.tag === undefined ? 0 : scope.program.types.tag(member.tag)}}`);
  const fields = scope.program.fresh("fields");
  const name = scope.program.fresh("witness");
  out.line(`LumoField ${fields}[] = {${children.join(", ")}};`, `LumoWitness ${name} = lumo_compound(${children.length}, ${fields}, ${type.kind === "sum"});`);
  return `&${name}`;
};
export const address = (value: CValue): string => value.type.native === undefined ? value.expression : `&(${value.expression})`;
export const storage = (type: CType, { scope, out }: Readonly<CEmission>, prefix = "value"): CValue => {
  const name = scope.program.fresh(prefix);
  if (type.native === undefined) {const table = witness(type, { scope, out }); out.line(`_Alignas(max_align_t) unsigned char ${name}[(${table})->size];`, `memset(${name}, 0, sizeof ${name});`);}
  else {out.line(`${type.native} ${name} = {0};`);}
  return { expression: name, type };
};
export const move = (target: CValue, source: CValue, { scope, out }: Readonly<CEmission>): void => {
  if (target.type.native === undefined || source.type.native === undefined) {out.line(`memcpy(${address(target)}, ${address(source)}, (${witness(target.type, { scope, out })})->size);`);}
  else {out.line(`${target.expression} = ${source.expression};`);}
};
export const drop = (value: CValue, { scope, out }: Readonly<CEmission>): void => {
  if (value.constant === true || value.type.kind === "plain") {return;}
  const table = witness(value.type, { scope, out });
  out.line(`(${table})->drop(${table}, ${address(value)});`);
};
export const duplicate = (value: CValue, { scope, out }: Readonly<CEmission>): CValue => {
  if (value.constant === true) {return value;}
  const result = storage(value.type, { scope, out }, "duplicate");
  const table = witness(value.type, { scope, out });
  out.line(`(${table})->dup(${table}, ${address(result)}, ${address(value)});`);
  return result;
};
export const field = (value: CValue, index: number, { scope, out }: Readonly<CEmission>): CValue => {
  const member = value.type.fields.at(index);
  if (member === undefined) {throw new Error(`internal error: field ${index} of ${value.type.key}`);}
  if (value.type.native !== undefined) {return { expression: `(${value.expression})${value.type.kind === "handler" || value.type.kind === "bundle" ? "->" : "."}${member.name}`, type: member.type };}
  const table = witness(value.type, { scope, out });
  const pointer = `((unsigned char *)${address(value)} + (${table})->fields[${index}].offset)`;
  return { expression: member.type.native === undefined ? pointer : `*(${member.type.native} *)${pointer}`, type: member.type };
};
export const unit = ({ scope, out }: Readonly<CEmission>): CValue => storage(scope.program.types.lower({ kind: "tuple", loc: { line: 1, column: 1 }, items: [] }), { scope, out }, "unit");
export const reuseDrops = ({ scope, out }: Readonly<CEmission>, start = 0, abort = false): void => {
  for (const token of scope.reuse.tokens.slice(start)) {
    if (!abort || token.abortLabel === scope.abortLabel) {out.line(`lumo_release(${token.expression});`, `${token.expression} = NULL;`);}
  }
};
export const frameDrops = ({ scope, out }: Readonly<CEmission>): void => {for (const value of scope.frame) {drop(value, { scope, out });}};
export const dropOwed = (names: readonly string[] | undefined, { scope, out }: Readonly<CEmission>): void => {
  for (const name of names ?? []) {
    const value = scope.environment.get(name);
    if (value === undefined) {throw new Error(`internal error: unbound abort obligation ${name}`);}
    drop(value, { scope, out });
  }
};
export const checkAbort = (aborts: boolean, owed: readonly string[] | undefined, { scope, out }: Readonly<CEmission>): void => {
  if (!aborts) {return;}
  out.line("if (lumo_abort.flag) {");
  dropOwed(owed, { scope, out });
  if (scope.abortLabel === undefined) {frameDrops({ scope, out });}
  reuseDrops({ scope, out }, 0, true);
  out.line(propagate(scope), "}");
};
export const local = (value: CValue, { scope, out }: Readonly<CEmission>): CValue => {
  if (value.constant !== true) {return value;}
  const result = storage(value.type, { scope, out }, "local");
  out.line(`${result.expression} = ${value.expression};`);
  return result;
};
