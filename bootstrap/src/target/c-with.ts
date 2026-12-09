import type { CEmission, CScope, CValue, Emitted, LoopTarget, TermOf } from "#src/target/c-block.ts";
import type { TypedWithHandler, TypedWithJoin } from "#src/typing/typed.ts";
import { drop, dropOwed, field, frameDrops, move, reuseDrops, storage, witness } from "#src/target/c-values.ts";
import { handlersOf, joinsOf } from "#src/with-entries.ts";
import { propagate, writer } from "#src/target/c-block.ts";
import type { CType } from "#src/target/c-types.ts";
import { convert } from "#src/target/c-convert.ts";
import { evidenceValue } from "#src/target/c-evidence.ts";
import { installCapability } from "#src/target/c-handler.ts";

interface HandlerEntry { readonly entry: TypedWithHandler; readonly type: CType }
interface WithFrame {
  readonly boundary: string;
  readonly caught: string;
  readonly done: string;
  readonly result: CValue;
  readonly reuseOpen: number;
  readonly entries: readonly HandlerEntry[];
  readonly instances: readonly (readonly CValue[])[];
  // The stack cell each instance is installed into.
  readonly cells: readonly (readonly string[])[];
  readonly requirements: readonly string[];
}
interface JoinEntry { readonly join: TypedWithJoin; readonly target: LoopTarget }

const bindInstances = (frame: WithFrame, bind: (name: string, value: CValue) => void, lookup: (name: string) => CValue | undefined): void => {
  for (const [position, { entry }] of frame.entries.entries()) {
    for (const [index, id] of entry.instances.entries()) {const value = frame.instances.at(position)?.at(index); if (value !== undefined) {bind(id, value);}}
    for (const binding of entry.bindings) {const value = lookup(binding.evidence); if (value !== undefined) {bind(binding.name, value);}}
  }

};
const frameScope = (frame: WithFrame, scope: Readonly<CScope>): Readonly<CScope> => {
  const capabilities = new Map(scope.capabilities);
  const installed = frame.instances.flat();
  bindInstances(frame, (name, value): void => {capabilities.set(name, value);}, (name) => capabilities.get(name));
  return { ...scope, capabilities, abortLabel: frame.caught, installed: [...scope.installed, ...installed] };
};
const installEntry = (frame: WithFrame, position: number, { scope, out }: Readonly<CEmission>): void => {
  const entry = frame.entries.at(position)?.entry;
  if (entry === undefined) {throw new Error("internal error: a with entry is missing");}
  const value = out.take(scope.program.emitTerm(entry.handler, scope));
  for (const [index, target] of (frame.instances.at(position) ?? []).entries()) {
    const cell = frame.cells.at(position)?.at(index) ?? "";
    move(target, installCapability(field(value, index, { scope, out }), { boundary: `&${frame.boundary}`, required: `&${frame.requirements[position]}`, cell }, { scope, out }), { scope, out });
  }
  drop(value, { scope, out });
};
const installHandlers = (frame: WithFrame, { scope, out }: Readonly<CEmission>): void => {
  for (const position of frame.entries.keys()) {
    out.line("{");
    installEntry(frame, position, { scope, out });
    out.line("}");
  }
};
const connectRequirements = (frame: WithFrame, { scope, out }: Readonly<CEmission>): void => {
  for (const [position, { entry, type }] of frame.entries.entries()) {
    for (const effect of type.requirements ?? []) {
      const original = type.source.kind === "handler" ? type.source.effects.findIndex((item) => scope.program.types.effect(item).name === effect.name) : -1;
      const id = entry.required.at(original);
      if (id === undefined) {throw new Error(`missing handler requirement ${effect.name}`);}
      out.line(`${frame.requirements[position]}.${effect.field} = ${evidenceValue(id, scope).expression};`);
    }
  }
};
const emitBody = (body: TermOf<"with">["body"], frame: WithFrame, { scope, out }: Readonly<CEmission>): void => {
  out.line("{");
  const value = out.take(scope.program.emitTerm(body, scope, frame.result.type));
  move(frame.result, convert(value, frame.result.type, { scope, out }), { scope, out });
  reuseDrops({ scope, out }, frame.reuseOpen);
  out.line(`goto ${frame.done};`, "}");
};
const emitJoins = (joins: readonly JoinEntry[], frame: WithFrame, { scope, out }: Readonly<CEmission>): void => {
  for (const { join, target } of joins) {
    const parameters = join.parameters.flatMap((parameter, index): readonly (readonly [string, CValue])[] => {const value = target.parameters.at(index); return value === undefined ? [] : [[parameter.name, value]];});
    const environment = new Map([...scope.environment, ...parameters]);
    out.line(`${target.label}:;`);
    emitBody(join.joinBody, frame, { scope: { ...scope, environment }, out });
  }
};
const emitAbort = (node: TermOf<"with">, frame: WithFrame, { scope, out }: Readonly<CEmission>): void => {
  out.line(`${frame.caught}:;`, `if (lumo_abort.boundary == &${frame.boundary}) { lumo_abort.flag = false; goto ${frame.done}; }`);
  dropOwed(node.abortOwed, { scope, out });
  for (const value of frame.instances.flat()) {drop(value, { scope, out });}
  if (scope.abortLabel === undefined) {frameDrops({ scope, out });}
  reuseDrops({ scope, out }, 0, true);
  out.line(propagate(scope), `${frame.done}:;`);
  for (const value of frame.instances.flat()) {drop(value, { scope, out });}
};
const prepareFrame = (node: TermOf<"with">, { scope, out }: Readonly<CEmission>): WithFrame => {
  const result = storage(scope.program.types.lower(node.type), { scope, out }, "with");
  const boundary = scope.program.fresh("boundary");
  out.line(`LumoBoundary ${boundary} = {${result.type.native === undefined ? result.expression : `&${result.expression}`}, ${witness(result.type, { scope, out })}};`);
  const entries = handlersOf(node.entries).map((entry): HandlerEntry => ({ entry, type: scope.program.types.lower(entry.handler.type) }));
  const instances = entries.map(({ type }) => type.fields.map((member) => storage(member.type, { scope, out }, "instance")));
  const cells = entries.map(({ type }) => type.fields.map((member) => {const name = scope.program.fresh("installed"); out.line(`${member.type.native?.replace(/\s*\*$/u, "") ?? ""} ${name};`); return name;}));
  const requirements = entries.map(({ type }) => {const name = scope.program.fresh("required"); out.line(`${type.required} ${name} = {0};`); return name;});
  return { result, boundary, entries, instances, cells, requirements, reuseOpen: scope.reuse.tokens.length, caught: scope.program.fresh("with_abort"), done: scope.program.fresh("with_done") };
};
const emitBodies = (input: { readonly node: TermOf<"with">; readonly frame: WithFrame; readonly joins: readonly JoinEntry[] }, context: Readonly<CEmission>): void => {
  emitBody(input.node.body, input.frame, context);
  emitJoins(input.joins, input.frame, context);
};
export const withTerm = (node: TermOf<"with">, scope: Readonly<CScope>): Emitted => {
  const out = writer();
  const frame = prepareFrame(node, { scope, out });
  const current = frameScope(frame, scope);
  installHandlers(frame, { scope: current, out });
  connectRequirements(frame, { scope: current, out });
  const joins = joinsOf(node.entries).map((join): JoinEntry => ({ join, target: { label: scope.program.fresh("join"), parameters: join.parameters.map((parameter) => storage(scope.program.types.lower(parameter.type), { scope: current, out }, "join_arg")), open: current.installed.length, reuseOpen: current.reuse.tokens.length } }));
  const inner: Readonly<CScope> = { ...current, loops: new Map([...current.loops, ...joins.map(({ join, target }): readonly [string, LoopTarget] => [join.name, target])]) };
  emitBodies({ node, frame, joins }, { scope: inner, out });
  emitAbort(node, frame, { scope, out });
  return out.done(frame.result);
};
