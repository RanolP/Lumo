import type { Binder, Expr, Type } from "#src/lipir/syntax.ts";
import type { CapabilityInstance, EffectReference } from "#src/syntax.ts";
import type { Projection, Scope } from "#src/lipir/projection.ts";
import type { TypedBundleEntry, TypedWithHandler } from "#src/typing/typed.ts";
import { nameId, variableId } from "#src/effects/variables.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { Evidence } from "#src/effects/demand.ts";
import type { EvidenceSource } from "#src/effects/evidence.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { installationId } from "#src/effects/evidence.ts";
import { variable } from "#src/lipir/projection.ts";

// Evidence in the projection (lipir.typ evidence): the checker tells evidence apart by its source (effects/evidence.ts),
// And only here does evidence get the names an evidence record's slots go by.

// What the enclosing function received for a capability variable (effects/demand.ts, resolve): a named requirement's
// Parameter or an unnamed one's variable, where it reads its own record, else the unnamed one's slot of the record it was
// Called with, which the slot's evidence name finds.
const receivedEvidence = (named: CapabilityInstance, scope: Readonly<Scope>, aliases: Aliases): Expr | undefined => scope.capabilities.get(variableId(aliases, named)) ?? (scope.received === undefined ? undefined : { kind: "slot", record: scope.received, key: evidenceName(aliases, named) });

// Evidence is a with's installed instance, or what the enclosing function received.
const evidenceOf = (source: EvidenceSource, scope: Readonly<Scope>, aliases: Aliases): Expr => {
  const found = source.kind === "installed" ? scope.installed.get(installationId(source.installation)) : receivedEvidence(source.variable, scope, aliases);
  if (found === undefined) {throw new Error(`internal error: unbound evidence of ${source.kind === "installed" ? "an installed instance" : source.variable.capability}`);}
  return found;
};

// The capability variable the instance or identifier names, if one is in scope.
const capabilityOf = (scope: Readonly<Scope>, named: CapabilityInstance, aliases: Aliases): Expr | undefined => scope.capabilities.get(variableId(aliases, named));

// The record a callee, a forced thunk or an operation is handed: its effects' evidence, by the evidence names of the
// Instances the callee uses.
const evidenceRecord = (evidence: readonly Evidence[], scope: Readonly<Scope>, aliases: Aliases): Expr => ({ kind: "keyed", entries: evidence.map(({ field, evidence: source }) => ({ key: evidenceName(aliases, field), value: evidenceOf(source, scope, aliases) })) });

// The evidence a clause's requirement takes.
interface Source { readonly requirement: EffectReference; readonly value: Expr }

// Where a clause's evidence comes from: the performer's record, by the evidence name of the instance the cap declaration
// Writes, or the with's required evidence.
const clauseSources = (entry: TypedBundleEntry, from: { readonly performer: Expr; readonly required: Expr }, aliases: Aliases): readonly Source[] => (entry.clauseEvidence ?? []).flatMap(({ requirement, operation: performed, required: position }): Source[] => {
  if (performed !== undefined) {return [{ requirement, value: { kind: "slot", record: from.performer, key: evidenceName(aliases, performed) } }];}
  return position === undefined || position < 0 ? [] : [{ requirement, value: { kind: "field", record: { kind: "load", cell: from.required }, index: position } }];
});

// The evidence a clause's named requirement `name` is passed.
const passed = (sources: readonly Source[], name: string): Expr => {
  const source = sources.find(({ requirement }) => requirement.name === name);
  if (source === undefined) {throw new Error(`internal error: a clause's requirement ${name} has no evidence`);}
  return source.value;
};

// The record a clause is called with: its unnamed requirements' evidence, by their evidence names; its named ones are
// Parameters (passed).
const clauseRecord = (sources: readonly Source[], aliases: Aliases): Expr => ({ kind: "keyed", entries: sources.flatMap(({ requirement, value }) => requirement.name === undefined ? [{ key: evidenceName(aliases, requirement), value }] : []) });

// A variable for each instance a handler installs, by the evidence the checker resolved to it, and each capability
// Variable the with binds, as the instance it stands for.
const instanceLocals = (entry: TypedWithHandler, caps: readonly Type[], projection: Projection): { readonly locals: readonly (readonly [number, Binder])[]; readonly named: readonly (readonly [number, Expr])[] } => {
  const locals = entry.instances.map((installation, index) => [installationId(installation), { name: projection.local("instance", caps[index]), type: caps[index] }] as const);
  const named = entry.bindings.map((binding) => {
    const local = new Map(locals).get(installationId(binding.installation));
    if (local === undefined) {throw new Error(`internal error: ${binding.name} names no installed instance`);}
    return [nameId(binding.name), variable(local.name)] as const;
  });
  return { locals, named };
};

export { capabilityOf, clauseRecord, clauseSources, evidenceOf, evidenceRecord, instanceLocals, passed };
