import type { CProgram, CScope, Emitted } from "#src/target/c-block.ts";
import { abortResult, assigned, dropOwed, functionHead, propagate, tagNumber, temporary, writer } from "#src/target/c-block.ts";

// A call of a C closure with its argument values; the names an abort through it owes are released before it propagates.
interface Invocation { readonly callee: string; readonly operands: readonly string[]; readonly abortOwed?: readonly string[] }
// One entry of a runtime bundle: its tag and the C value stored under it.
type BundleSlot = readonly [tag: string, value: string];

const unit = (scope: CScope): Emitted => assigned(scope, "unit", "lumo_tuple(0, NULL)");

// A tag leading a tuple is a constructor tag; anywhere else a tag is a string value.
const tagValue = (tag: string, role: "tag" | "string", scope: CScope): Emitted => assigned(scope, role, `${role === "tag" ? "lumo_tag" : "lumo_string"}(${tagNumber(scope.program, tag)})`);

const bundleEntry = (bundle: string, tag: string, scope: CScope): string => `lumo_bundle_get(${bundle}, ${tagNumber(scope.program, tag)})`;
// A borrowed entry stays owned by its bundle; an owned entry is a duplicate the caller releases.
const borrowedEntry = (bundle: string, tag: string, scope: CScope): Emitted => assigned(scope, "entry", bundleEntry(bundle, tag, scope));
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

const capabilityArgument = (name: string, scope: CScope): string => {
  const local = scope.environment.get(name);
  if (local === undefined) {throw new Error(`internal error: unbound capability '${name}' in C emitter`);}
  return local;
};

const call = (invocation: Invocation, scope: CScope): Emitted => {
  const array = scope.program.fresh("arguments");
  const result = scope.program.fresh("call");
  const out = writer();
  out.line(
    `LumoValue ${array}[] = {${invocation.operands.join(", ")}};`,
    `LumoResult ${result} = lumo_call(${invocation.callee}, capabilities, ${invocation.operands.length}, ${array});`,
    `if (${result}.status != 0) {`,
    ...dropOwed(invocation.abortOwed, scope, "  "),
    `  ${abortResult} = ${result};`,
    propagate(scope, "  "),
    "}",
  );
  return out.done(`${result}.value`);
};

export { borrowedEntry, bundleOf, call, capabilityArgument, globalClosure, globalFunction, globalThunk, ownedEntry, tagValue, unit };
export type { BundleSlot, Invocation };
