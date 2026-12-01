import type { CEmission, CValue } from "#src/target/c-block.ts";
import type { CSignature, CType } from "#src/target/c-types.ts";
import { address, checkAbort, local, move, storage } from "#src/target/c-values.ts";
import { resultC, signatureArguments } from "#src/target/c-signature.ts";
import { reuseTokens, shapeOf, writer } from "#src/target/c-block.ts";

interface Conversion extends CEmission { readonly convert: (value: CValue, target: CType, context?: Readonly<CEmission>) => CValue }
interface Adapter { readonly value: CValue; readonly target: CType; readonly source: CSignature; readonly shape: CSignature }

const evidence = ({ source, shape }: Readonly<Adapter>, context: Readonly<Conversion>): string => {
  const name = context.scope.program.fresh("adapted_evidence");
  const fields = source.effects.map((effect) => {
    const provided = shape.effects.find((item) => item.name === effect.name) ?? shape.effects.find((item) => item.position === effect.position);
    if (provided === undefined) {throw new Error(`internal error: missing closure evidence ${effect.name}`);}
    return `.${effect.field} = evidence->${provided.field}`;
  });
  context.out.line(`${source.evidence} ${name} = {${fields.join(", ") || "0"}};`);
  return `&${name}`;
};
const operands = ({ source, shape }: Readonly<Adapter>, context: Readonly<Conversion>): readonly string[] => shape.parameters.map((type, index) => {
  const target = source.parameters.at(index);
  if (target === undefined) {throw new Error("internal error: missing closure adapter parameter");}
  const value = context.convert({ expression: `arg_${index}`, type }, target, context);
  return target.native === undefined ? address(local(value, context)) : value.expression;
});
const returnValue = (value: CValue, target: CType, context: Readonly<Conversion>): void => {
  const converted = context.convert(value, target, context);
  if (target.native === undefined) {move({ expression: "output", type: target }, converted, context); context.out.line("return;");}
  else {context.out.line(`return ${converted.expression};`);}
};
const adapterCode = (input: Readonly<Adapter>, names: readonly string[], context: Readonly<Conversion>): string => {
  const [code, out] = [context.scope.program.fresh("closure_adapter"), writer()] as const;
  const witnesses = new Map([...names.map((name, index) => [name, `self->env.types[${index}]`] as const), ...input.shape.types.map((parameter, index) => [parameter.name, `type_${index}`] as const), ...input.source.types.map((parameter, index) => [parameter.name, `type_${index}`] as const)]);
  const current = { ...context, out, scope: { ...context.scope, witnesses, result: input.shape.result, signature: input.shape, abortLabel: undefined, frame: [], installed: [], reuse: reuseTokens() } };
  const result = storage(input.source.result, current, "adapted_result");
  const args = [evidence(input, current), ...input.source.types.map((_parameter, index) => `type_${index}`), "original", "boundary", ...input.source.result.native === undefined ? [address(result)] : [], ...operands(input, current)];
  out.line(`${input.value.type.native} original = ${input.value.constant === true ? input.value.expression : `*(${input.value.type.native} *)lumo_capture(&self->env, 0)`};`, `${input.source.result.native === undefined ? "" : `${result.expression} = `}original->code(${args.join(", ")});`);
  checkAbort(input.source.aborts, [], current);
  returnValue(result, input.shape.result, current);
  context.scope.program.define(`static ${resultC(input.shape)} ${code}(${signatureArguments(input.shape, input.target.native ?? "void *").join(", ")}) {\n${out.lines.map((line) => `  ${line}`).join("\n")}\n}`);
  return code;
};
const staticAdapter = (input: Readonly<Adapter>, code: string, context: Readonly<Conversion>): CValue => {
  const name = context.scope.program.fresh("static_adapter");
  context.scope.program.define(`static ${input.target.native?.replace(/\s*\*$/u, "")} ${name} = {.env = {.header = {0, sizeof(${name}), NULL}}, .code = ${code}};`);
  return { expression: `&${name}`, type: input.target, constant: true };
};
export const adaptClosure = (value: CValue, target: CType, context: Readonly<Conversion>): CValue => {
  const input = { value, target, source: shapeOf(value.type), shape: shapeOf(target) };
  const names = [...context.scope.witnesses.keys()];
  const code = adapterCode(input, names, context);
  if (value.constant === true && names.length === 0) {return staticAdapter(input, code, context);}
  const original = local(value, context);
  const result = storage(target, context, "adapted_closure");
  const table = context.scope.program.fresh("adapter_types");
  context.out.line(`const LumoWitness *${table}[] = {${[...context.scope.witnesses.values()].join(", ")}};`, `${result.expression} = (${target.native})lumo_environment(sizeof(*${result.expression}), 1, (const LumoWitness *[]){&lumo_w_pointer}, (const void *[]){${address(original)}}, ${names.length}, ${table}, (${original.expression})->env.boundary);`, `${result.expression}->code = ${code};`);
  return result;
};
