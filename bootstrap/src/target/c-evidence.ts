import type { CEmission, CProgram, CScope, CValue, TermOf } from "#src/target/c-block.ts";
import { caseTag, cellCall, defaultAlloc, operation, ownerFree, someBlock } from "#src/target/c-text.ts";
import type { CSignature } from "#src/target/c-types.ts";
import type { Evidence } from "#src/effects/demand.ts";
import { handedKey } from "#src/effects/demand.ts";
import { shapeOf } from "#src/target/c-block.ts";

const evidenceValue = (id: string, scope: Readonly<CScope>): CValue => {
  const key = handedKey(id) ?? id;
  const value = scope.capabilities.get(id) ?? scope.capabilities.get(key);
  if (value === undefined) {throw new Error(`internal error: unbound C evidence ${id}; available ${[...scope.capabilities.keys()].join(", ")}`);}
  return value;
};
const handout = (shape: CSignature, given: { readonly evidence: readonly Evidence[]; readonly arguments?: TermOf<"call">["capabilityArguments"] }, { scope, out }: Readonly<CEmission>): string => {
  const name = scope.program.fresh("handout");
  const entries = shape.effects.map((effect) => {
    const explicit = given.arguments?.find((argument) => argument.name === effect.name);
    const implicit = given.evidence.find((entry) => entry.key === effect.key);
    const value = explicit === undefined ? evidenceValue(implicit?.evidence ?? effect.key, scope) : scope.capabilities.get(explicit.capability) ?? evidenceValue(explicit.evidence, scope);
    return `.${effect.field} = ${value.expression}`;
  });
  out.line(`${shape.evidence} ${name} = {${entries.join(", ") || "0"}};`);
  return `&${name}`;
};
const receivedEvidence = (shape: CSignature, scope: Readonly<CScope>): Readonly<ReadonlyMap<string, CValue>> => new Map(shape.effects.flatMap((effect) => {
  const value = { expression: `evidence->${effect.field}`, type: scope.program.types.cap(effect.capability, effect.arguments) };
  return [[effect.name, value], [effect.key, value]];
}));

// A heap cell is built from the Alloc evidence its LTIR term required, and its header records that Alloc's Owner
// (ltir.typ 셀 할당, 셀 헤더). A cell built from the runtime's own Alloc takes the runtime's fast path; one from any other
// Alloc gets its Block through that cap's allocate. A cell no LTIR term builds, such as a converted handler, comes from
// The runtime's Alloc, which is outermost.

const throughs = new WeakMap<Readonly<CProgram>, string>();
// The function the runtime calls for a cell's Block from a program's Alloc cap, which is its context.
const through = (program: Readonly<CProgram>): string => {
  const known = throughs.get(program);
  if (known !== undefined) {return known;}
  const name = program.fresh("alloc_through");
  const { result } = shapeOf(operation(program, "Alloc", "allocate").type);
  const given = cellCall(program, ["Alloc", "allocate"], { cell: "alloc", args: "size, LUMO_CELL_ALIGN" });
  program.define(`static struct lumo_cap_Alloc ${defaultAlloc};`, `static bool ${name}(void *context, size_t size, LumoBlock *block) { struct lumo_cap_Alloc *alloc = context; ${result.native} given = ${given}; if (*(const int *)&given == ${caseTag(program, result, "Option.none")}) { return false; } *block = ${someBlock(result, "given")}; return true; }`);
  throughs.set(program, name);
  return name;
};

// The `const LumoAllocator *` a cell is built from: NULL, the runtime's default, unless the cell's term required other
// Alloc evidence.
const cellAllocator = (allocator: string | undefined, { scope, out }: Readonly<CEmission>): string => {
  if (allocator === undefined) {return "NULL";}
  const alloc = evidenceValue(allocator, scope).expression;
  const name = scope.program.fresh("allocator");
  out.line(`LumoAllocator ${name} = {${through(scope.program)}, ${alloc}, (${alloc})->owner};`);
  return `(${alloc} == &${defaultAlloc} ? NULL : &${name})`;
};

// A handler that implements Alloc and Owner makes that Owner its Alloc's: the cells its Alloc builds record it. An Alloc
// With no Owner beside it, as an arena, frees no cell's Block.
const ownAlloc = (caps: Readonly<ReadonlyMap<string, CValue>>, { scope, out }: Readonly<CEmission>): void => {
  const [alloc, owner] = [caps.get("Alloc"), caps.get("Owner")];
  if (alloc === undefined || owner === undefined) {return;}
  out.line(`(${alloc.expression})->owner = (LumoOwner){${ownerFree(scope.program)}, ${owner.expression}};`);
};

export { cellAllocator, evidenceValue, handout, ownAlloc, receivedEvidence };
