import type { CProgram, CScope, Emitted } from "#src/target/c-block.ts";
import { abortResult, assigned, dropOwed, functionHead, propagate, tagNumber, temporary, writer } from "#src/target/c-block.ts";
import { handedId, handedKey } from "#src/effects/demand.ts";
import type { Evidence } from "#src/effects/demand.ts";

// A call of a C closure with its argument values and the evidence bundle it is handed; the names an abort through it owes are released before it propagates.
interface Invocation { readonly callee: string; readonly operands: readonly string[]; readonly evidence: Handout; readonly abortOwed?: readonly string[] }
// The C bundle a callee is handed, and whether the call built it fresh and so releases it.
interface Handout { readonly value: string; readonly fresh: boolean }
// One entry of a runtime bundle: its tag and the C value stored under it.
type BundleSlot = readonly [tag: string, value: string];

const unit = (scope: CScope): Emitted => assigned(scope, "unit", "lumo_tuple(0, NULL)");

// A tag leading a tuple is a constructor tag; anywhere else a tag is a string value.
const tagValue = (tag: string, role: "tag" | "string", scope: CScope): Emitted => assigned(scope, role, `${role === "tag" ? "lumo_tag" : "lumo_string"}(${tagNumber(scope.program, tag)})`);

const bundleEntry = (bundle: string, tag: string, scope: CScope): string => `lumo_bundle_get(${bundle}, ${tagNumber(scope.program, tag)})`;
// A borrowed entry stays owned by its bundle; an owned entry is a duplicate the caller releases.
const borrowedEntry = (bundle: string, tag: string, scope: CScope): Emitted => assigned(scope, "entry", bundleEntry(bundle, tag, scope));
const borrowSlot = (bundle: string, slot: { readonly tag: string; readonly value: string }, scope: CScope): string => `lumo_bundle_borrow(${bundle}, ${tagNumber(scope.program, slot.tag)}, ${slot.value});`;
const ownedEntry = (bundle: string, tag: string, scope: CScope): Emitted => assigned(scope, "entry", `lumo_dup(${bundleEntry(bundle, tag, scope)})`);

const bundleOf = (slots: readonly BundleSlot[], scope: CScope): Emitted => {
  const keys = scope.program.fresh("keys");
  const array = scope.program.fresh("entries");
  const out = writer();
  const result = out.take(temporary(scope, "bundle"));
  out.line(
    `const size_t ${keys}[] = {${slots.map(([tag]) => tagNumber(scope.program, tag)).join(", ")}};`,
    `LumoValue ${array}[] = {${slots.map(([, value]) => value).join(", ")}};`,
    `${result} = lumo_bundle(${slots.length}, ${keys}, ${array});`,
  );
  return out.done(result);
};

const globalFunction = (name: string, program: CProgram): string => {
  const global = program.functions.get(name);
  if (global === undefined) {throw new Error(`internal error: unbound '${name}' in C emitter`);}
  return global;
};

const globalClosure = (name: string, scope: CScope): Emitted => assigned(scope, "closure", `lumo_closure(${globalFunction(name, scope.program)}, 0, NULL)`);

// A global function used as a value is a thunk: its code takes no arguments and returns the function closure.
const globalThunk = (name: string, scope: CScope): Emitted => {
  const global = globalFunction(name, scope.program);
  const codeName = scope.program.fresh("closure_code");
  const out = writer();
  out.define(`${functionHead(codeName)} {\n  (void)capabilities; (void)captures; (void)boundary; (void)argc; (void)argv;\n  return LUMO_NORMAL(lumo_closure(${global}, 0, NULL));\n}`);
  return out.done(out.take(assigned(scope, "closure", `lumo_closure(${codeName}, 0, NULL)`)));
};

// The C value of an evidence id: a with's installed instance by its id, any other by the key it is handed under.
const evidenceValue = (id: string, scope: CScope): Emitted => {
  const key = handedKey(id);
  if (key !== undefined) {
    const variable = scope.environment.get(key);
    if (variable !== undefined) {return { lines: [], definitions: [], value: variable };}
    return borrowedEntry("capabilities", scope.evidenceKeys?.get(key) ?? key, scope);
  }
  const local = scope.environment.get(`evidence:${id}`);
  if (local === undefined) {throw new Error(`internal error: unbound evidence '${id}' in C emitter`);}
  return { lines: [], definitions: [], value: local };
};

// Evidence that hands the callee exactly what the caller was handed passes the caller's own bundle, so such a call needs no allocation and may stay a tail call.
const handsOver = (evidence: readonly Evidence[]): boolean => evidence.every((entry) => entry.evidence === handedId(entry.key));

// A fresh bundle of the evidence, each value duplicated under the key the callee names it by.
const evidenceBundle = (evidence: readonly Evidence[], scope: CScope): Emitted => {
  const out = writer();
  const values = evidence.map((entry) => `lumo_dup(${out.take(evidenceValue(entry.evidence, scope))})`);
  const own = out.take(temporary(scope, "evidence"));
  const keys = scope.program.fresh("keys");
  const array = scope.program.fresh("entries");
  out.line(`const size_t ${keys}[] = {${evidence.map((entry) => tagNumber(scope.program, entry.key)).join(", ")}};`, `LumoValue ${array}[] = {${values.join(", ")}};`, `${own} = lumo_bundle(${values.length}, ${keys}, ${array});`);
  return out.done(own);
};

// The bundle a callee or an operation is handed: its effects' evidence under the callee's names, and, for a row, everything the caller was handed.
const handout = (given: { readonly evidence: readonly Evidence[]; readonly forwardsRow: boolean }, scope: CScope): Emitted & { readonly fresh: boolean } => {
  const mapped = given.evidence.some((entry) => (scope.evidenceKeys?.get(entry.key) ?? entry.key) !== entry.key);
  if (handsOver(given.evidence) && !mapped) {return { lines: [], definitions: [], value: "capabilities", fresh: false };}
  const out = writer();
  const own = out.take(evidenceBundle(given.evidence, scope));
  if (!given.forwardsRow) {return { ...out.done(own), fresh: true };}
  const merged = out.take(temporary(scope, "evidence"));
  out.line(`${merged} = lumo_bundle_overlay(capabilities, ${own});`, `lumo_drop(${own});`);
  return { ...out.done(merged), fresh: true };
};

const call = (invocation: Invocation, scope: CScope): Emitted => {
  const array = scope.program.fresh("arguments");
  const result = scope.program.fresh("call");
  const out = writer();
  out.line(
    `LumoValue ${array}[] = {${invocation.operands.join(", ")}};`,
    `LumoResult ${result} = lumo_call(${invocation.callee}, ${invocation.evidence.value}, ${invocation.operands.length}, ${array});`,
    ...invocation.evidence.fresh ? [`lumo_drop(${invocation.evidence.value});`] : [],
    `if (${result}.status != 0) {`,
    ...dropOwed(invocation.abortOwed, scope, "  "),
    `  ${abortResult} = ${result};`,
    propagate(scope, "  "),
    "}",
  );
  return out.done(`${result}.value`);
};

export { borrowSlot, borrowedEntry, bundleOf, call, globalClosure, globalFunction, evidenceValue, globalThunk, handout, handsOver, ownedEntry, tagValue, unit };
export type { BundleSlot, Handout, Invocation };
