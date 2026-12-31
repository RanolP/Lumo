import type { CProgram, OperationInfo } from "#src/target/c-program.ts";
import { cIdentifier, prototypeParameters, resultC, returnC, shapeOf } from "#src/target/c-types.ts";
import { define, operation, staticClosure } from "#src/target/c-program.ts";
import type { CapDeclaration } from "#src/lipir/syntax.ts";
import { rootLocal } from "#src/link.ts";
import { runtimeProvided } from "#src/interface.ts";

const passable: ReadonlySet<string> = new Set(["uint8_t", "uint16_t", "uint32_t", "uint64_t", "int8_t", "int16_t", "int32_t", "int64_t", "size_t", "ptrdiff_t"]);
// The C function that implements an operation outside the program: `lumo_extern_Clock_now` for the root module's `Clock`'s
// `now`, and the cap's LTIR name for another module's (ltir.typ, 고유 이름).
const externSymbol = (program: Readonly<CProgram>, capability: string, tag: string): string => `lumo_extern_${cIdentifier(rootLocal(program.root, capability))}_${cIdentifier(tag)}`;

// An operation of a cap from outside the program calls its extern C function; only integers and () cross that boundary.
const externOperation = (program: Readonly<CProgram>, name: string, [tag, info]: readonly [string, OperationInfo]): string => {
  const shape = shapeOf(info.type);
  const natives = shape.parameters.map((type) => type.native ?? "");
  const unit = shape.result.native === "LumoUnit";
  if (natives.some((native) => !passable.has(native)) || (!unit && !passable.has(shape.result.native ?? ""))) {throw new Error(`${name}.${tag}: an operation implemented outside the program takes and returns only integers and () on the C target`);}
  const symbol = externSymbol(program, name, tag);
  const call = `${symbol}(${natives.map((_native, index) => `arg_${index}`).join(", ")})`;
  const code = program.types.fresh("extern_operation");
  define(program, `${unit ? "void" : shape.result.native ?? ""} ${symbol}(${natives.join(", ") || "void"});`, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${unit ? `${call}; ${returnC(shape, "(LumoUnit){0}")}` : returnC(shape, call)} }`);
  return `.${info.slot} = ${staticClosure(program, code)}`;
};

// A cap that nothing in the program implements comes from outside it, from code linked into the program.
const externCapability = (program: Readonly<CProgram>, capability: Readonly<CapDeclaration>): string => {
  const { name } = capability;
  const slots = capability.operations.map(({ key }) => externOperation(program, name, [key, operation(program, name, key)]));
  const cell = program.types.fresh("extern_capability");
  define(program, `static struct lumo_cap_${cIdentifier(name)} ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
  return `&${cell}`;
};

// Caps that handlers inside the program implement are not main's requirements, so they get no extern functions.
const externCapabilities = (program: Readonly<CProgram>, required: Readonly<ReadonlySet<string>>): readonly (readonly [string, string])[] => program.lipir.caps.filter(({ name, parameters }) => required.has(name) && !runtimeProvided.has(name) && parameters.length === 0).map((capability) => [capability.name, externCapability(program, capability)]);

export { externCapabilities };
