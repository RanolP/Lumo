import type { CEmission, CProgram, CScope, CValue, Emitted, OperationInfo, TermOf, Writer } from "#src/target/c-block.ts";
import type { CSignature, CType } from "#src/target/c-types.ts";
import { cellAllocator, ownAlloc } from "#src/target/c-evidence.ts";
import { resultC, signatureArguments } from "#src/target/c-signature.ts";
import { shapeOf, writer } from "#src/target/c-block.ts";
import { closure } from "#src/target/c-function.ts";
import { substitute } from "#src/types/substitute.ts";

const clauseEvidence = (entry: Clause, context: { readonly type: CType; readonly handler: CType; readonly operation: CSignature }, out: Writer): string => {
  const { type, handler, operation } = context;
  const shape = shapeOf(type);
  const entries = shape.effects.map((effect) => {
    const mapping = entry.clauseEvidence?.find((item) => item.key === effect.key || item.key === effect.name);
    const requiredIndex = mapping?.required ?? -1;
    const sourceEffect = handler.source.kind === "handler" ? handler.source.effects[requiredIndex] : undefined;
    const required = sourceEffect === undefined ? undefined : handler.requirements?.find((item) => item.name === (sourceEffect.name ?? effect.name));
    const own = operation.effects.find((item) => item.key === mapping?.operation);
    const requiredValue = required === undefined ? "NULL" : `((const ${handler.required} *)self->env.required)->${required.field}`;
    const value = own === undefined ? requiredValue : `evidence->${own.field}`;
    return `.${effect.field} = ${value}`;
  });
  out.line(`${shape.evidence} clause_evidence = {${entries.join(", ") || "0"}};`);
  return "&clause_evidence";
};
type Clause = TermOf<"handler">["capabilities"][number]["entries"][number];
const adapterReturn = (call: string, input: { readonly target: CSignature; readonly shape: CSignature }, out: Writer): void => {
  const { target, shape } = input;
  if (target.result.native === undefined) {if (shape.result.native !== undefined) {out.line(`${shape.result.native} result = {0};`);} out.line(`${call};`, shape.result.native === undefined ? "return;" : "return result;");}
  else if (shape.result.native === undefined) {out.line(`${target.result.native} result = ${call};`, "memcpy(output, &result, sizeof result);", "return;");}
  else {out.line(`return ${call};`);}

};
const adapterBody = (input: { readonly target: CSignature; readonly shape: CSignature; readonly evidence: string }, { out }: Readonly<CEmission>): void => {
  const { target, shape, evidence } = input;
  const argumentsC = target.parameters.map((type, index) => {
    if (type.native === undefined) {return `arg_${index}`;}
    return shape.parameters.at(index)?.native === undefined ? `*(${type.native} *)arg_${index}` : `(${type.native})arg_${index}`;
  });
  const call = `clause->code(${[evidence, ...target.types.map((_parameter, index) => `type_${index}`), "clause", "boundary", ...target.result.native === undefined ? [shape.result.native === undefined ? "output" : "&result"] : [], ...argumentsC].join(", ")})`;
  adapterReturn(call, { target, shape }, out);
};
const adapter = (entry: Clause, input: { readonly handler: CType; readonly capName: string; readonly operation: OperationInfo; readonly clause: CValue }, scope: Readonly<CScope>): string => {
  const { handler, capName, operation, clause } = input;
  const shape = shapeOf(operation.type);
  const target = shapeOf(clause.type);
  const name = scope.program.fresh("clause_adapter");
  const out = writer();
  out.line(`${clause.type.native} clause = (${clause.type.native})self->${operation.capture};`);
  const evidence = clauseEvidence(entry, { type: clause.type, handler, operation: shape }, out);
  adapterBody({ target, shape, evidence }, { scope, out });
  scope.program.define(`static ${resultC(shape)} ${name}(${signatureArguments(shape, `struct lumo_cap_${capName} *`).join(", ")}) {\n${out.lines.join("\n")}\n}`);
  return name;
};
interface HandlerClause { readonly operation: OperationInfo; readonly value: CValue; readonly code: string }
// A handler that captures anything is built from the Alloc evidence `allocator` names.
interface HandlerInput { readonly capability: TermOf<"handler">["capabilities"][number]; readonly type: CType; readonly result: CType; readonly allocator?: string }
const clauseType = (entry: Clause, input: HandlerInput, { program }: Readonly<CScope>): CType => {
  const capability = program.capabilities.get(input.capability.capability);
  const operation = capability?.operations.get(entry.tag);
  if (capability === undefined || operation === undefined) {throw new Error("internal error: missing clause operation");}
  const source = program.types.expand(entry.value.type);
  const declared = operation.type.source.kind === "forall" ? operation.type.source.body : operation.type.source;
  if (source.kind !== "function" || declared.kind !== "function") {throw new Error("internal error: clause operation is not a function");}
  const substitutions = new Map(capability.declaration.parameters.flatMap((parameter, index) => {
    const argument = input.capability.args?.at(index);
    return argument === undefined ? [] : [[parameter.name, argument] as const];
  }));
  return program.types.lower({ ...source, result: substitute(declared.result, substitutions) });
};
const handlerClauses = (input: HandlerInput, { scope, out }: Readonly<CEmission>): readonly HandlerClause[] => {
  const { capability, type } = input;
    const cap = scope.program.capabilities.get(capability.capability);
    if (cap === undefined) {throw new Error("internal error: missing C capability");}
    return capability.entries.map((entry): HandlerClause => {
      if (entry.value.kind !== "function") {throw new Error("internal error: handler clause is not a function");}
      const value = out.take(closure({ type: clauseType(entry, input, scope), body: entry.value.body, parameters: entry.value.parameters, abortType: input.result, clause: true, allocator: input.allocator }, scope));
      const operation = cap.operations.get(entry.tag);
      if (operation === undefined) {throw new Error("internal error: missing operation slot");}
      return { operation, value, code: adapter(entry, { handler: type, capName: capability.capability, operation, clause: value }, scope) };
    });

};
const handlerCapability = (input: HandlerInput, { scope, out }: Readonly<CEmission>): CValue => {
  const { capability } = input;
  const clauses = handlerClauses(input, { scope, out });
    const name = scope.program.fresh("handler_cap");
    const entries = clauses.flatMap(({ operation, value, code }) => [`.${operation.slot} = ${code}`, `.${operation.capture} = ${value.expression}`]);
    if (clauses.every(({ value }) => value.constant === true)) {
      scope.program.define(`static struct lumo_cap_${capability.capability} ${name} = {.env = {.header = {0}}, ${entries.join(", ")}};`);
      return { expression: `&${name}`, type: scope.program.types.cap(capability.capability, capability.args), constant: true };
    }
    out.line(`struct lumo_cap_${capability.capability} *${name} = lumo_allocate_from(${cellAllocator(input.allocator, { scope, out })}, sizeof(*${name}), lumo_dispose_cap_${capability.capability});`, ...entries.map((entry) => `${name}->${entry.slice(1)};`));
    return { expression: name, type: scope.program.types.cap(capability.capability, capability.args) };
};
export const declareCapabilities = (program: Readonly<CProgram>): void => {
  for (const [name, capability] of program.capabilities) {
    const members = [...capability.operations.values()].map((operation) => `${resultC(shapeOf(operation.type))} (*${operation.slot})(${signatureArguments(shapeOf(operation.type), `struct lumo_cap_${name} *`, false).join(", ")});`);
    const captures = [...capability.operations.values()].map((operation) => `void *${operation.capture};`);
    // An Alloc cap also holds its Owner, which the cells built from it record.
    program.types.declare(`struct lumo_cap_${name} { LumoEnv env; ${members.join(" ")} ${captures.join(" ")}${name === "Alloc" ? " LumoOwner owner;" : ""} };`);
    program.define(`static void lumo_dispose_cap_${name}(LumoHeader *header) { struct lumo_cap_${name} *self = (void *)header; ${[...capability.operations.values()].map((operation) => `lumo_release(self->${operation.capture});`).join(" ")} }`);
  }
};
// A with installs a handler's cap into a copy in its own stack frame, `cell`, under its boundary and requirements.
// No installed capability outlives its with, so the copy needs no allocation.
// The with's last release of the copy releases the closures it shares with the original.
export const installCapability = (value: CValue, installation: { readonly boundary: string; readonly required: string; readonly cell: string }, { scope, out }: Readonly<CEmission>): CValue => {
  const { boundary, required, cell } = installation;
  const entry = [...scope.program.capabilities].find(([name]: readonly [string, unknown]) => value.type.key === `cap:${name}`);
  if (entry === undefined) {throw new Error(`internal error: cannot install ${value.type.key}`);}
  const [name, cap] = entry;
  out.line(`memcpy(&${cell}, ${value.expression}, sizeof ${cell});`, `${cell}.env.header = (LumoHeader){LUMO_REFERENCE_ONE, lumo_dispose_cap_${name}};`, `${cell}.env.boundary = ${boundary}; ${cell}.env.required = ${required};`);
  out.line(...[...cap.operations.values()].map((operation) => `lumo_retain(${cell}.${operation.capture});`));
  return { expression: `(&${cell})`, type: value.type };
};
export const aggregateCell = (type: CType, values: readonly CValue[], { scope, out, allocator }: Readonly<CEmission> & { readonly allocator?: string }): CValue => {
  const native = type.native?.replace(/\s*\*$/u, "");
  const dispose = scope.program.fresh("dispose_slots");
  scope.program.define(`static void ${dispose}(LumoHeader *header) { ${type.native} self = (void *)header; ${type.fields.map((member) => `lumo_release(self->${member.name});`).join(" ")} }`);
  const name = scope.program.fresh("slots");
  if (values.every((value) => value.constant === true)) {
    scope.program.define(`static ${native} ${name} = {.env = {.header = {0}}, ${values.map((value, index) => `.${type.fields.at(index)?.name} = ${value.expression}`).join(", ")}};`);
    return { expression: `&${name}`, type, constant: true };
  }
  out.line(`${type.native} ${name} = lumo_allocate_from(${cellAllocator(allocator, { scope, out })}, sizeof(*${name}), ${dispose});`, ...values.map((value, index) => `${name}->${type.fields.at(index)?.name} = ${value.expression};`));
  return { expression: name, type };
};
export const handler = (node: TermOf<"handler">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const type = scope.program.types.lower(node.type);
  const values = node.capabilities.map((capability): CValue => 
    handlerCapability({ capability, type, result: scope.program.types.lower(node.result), allocator: node.allocator }, { scope, out })
  );
  ownAlloc(new Map(node.capabilities.map((capability, index) => [capability.capability, values[index]])), { scope, out });
  return out.done(aggregateCell(type, values, { scope, out, allocator: node.allocator }));
};
