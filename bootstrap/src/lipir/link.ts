import type { Copies, Fixed, Knowns } from "#src/lipir/function-linker.ts";
import type { Expr, KeyedType, LipirFunction, Program } from "#src/lipir/syntax.ts";
import { FunctionLinker, entriesOf, nothing } from "#src/lipir/function-linker.ts";
import { InstalledCaps, heldKey, typesText } from "#src/lipir/installed-caps.ts";
import type { Given } from "#src/lipir/given.ts";
import type { Held } from "#src/lipir/installed-caps.ts";
import { closed } from "#src/lipir/closed.ts";
import { isGiven } from "#src/lipir/given.ts";
import { polymorphicallyRecursive } from "#src/lipir/polymorphic.ts";

// Static linking over a program (lipir.typ 정적 연결): the functions its host reaches, each copied once for each thing its
// Calls fix.

const capKeys = (knowns: Knowns): readonly string[] => [...knowns].map(([name, { key }]: readonly [string, Given]) => `${name}=${key}`).toSorted();
const copyKey = ({ name }: Readonly<LipirFunction>, { types, evidence, variables, held }: Readonly<Fixed>): string => JSON.stringify([name, typesText(types), capKeys(evidence), capKeys(variables), [...held].map(([variable, each]: readonly [string, Held]) => `${variable}=${heldKey(each)}`)]);

// Which entries of an exported function's evidence the platform gives.
type Platform = (entry: KeyedType, exported: string) => boolean;

const unfixed: Fixed = { types: [], evidence: nothing, variables: nothing, held: new Map() };

class Linker implements Copies {
  public readonly caps = new InstalledCaps();
  public readonly polymorphic: Readonly<ReadonlySet<string>>;
  private readonly functions: ReadonlyMap<string, LipirFunction>;
  private readonly exports: ReadonlySet<string>;
  private readonly names = new Map<string, string>();
  private readonly pending: { readonly item: LipirFunction; readonly fixed: Fixed; readonly name: string }[] = [];

  public constructor(program: Readonly<Program>, exported: readonly string[]) {
    this.exports = new Set(exported);
    this.functions = new Map(program.functions.map((item) => [item.name, item]));
    this.polymorphic = polymorphicallyRecursive(program.functions);
  }

  // The functions the exports reach.
  public from(exported: readonly string[], platform: Platform): readonly LipirFunction[] {
    const made = exported.map((name) => this.exported(this.function(name), (entry) => platform(entry, name)));
    for (let next = this.pending.pop(); next !== undefined; next = this.pending.pop()) {made.push(new FunctionLinker(this, next.item, next.fixed).linked(next.name));}
    return made;
  }

  public function(name: string): LipirFunction {
    const item = this.functions.get(name);
    if (item === undefined) {throw new Error(`internal error: no LIPIR function ${name}`);}
    return item;
  }

  // The copy of a function for what is fixed, made once. One nothing is fixed for is the function itself, unless its host
  // Calls it and so may have been given something.
  public copy(item: LipirFunction, fixed: Fixed): string {
    const key = copyKey(item, fixed);
    const known = this.names.get(key);
    if (known !== undefined) {return known;}
    const name = key === copyKey(item, unfixed) && !this.exports.has(item.name) ? item.name : `${item.name}@${this.names.size}`;
    this.names.set(key, name);
    this.pending.push({ item, fixed, name });
    return name;
  }

  // An exported function keeps the form its host calls it in, around the copy made for what the platform gives it. A cap
  // For one of its type parameters is known only when it is called.
  private exported(item: LipirFunction, platform: (entry: KeyedType) => boolean): LipirFunction {
    const gives = (entry: KeyedType): boolean => closed(entry.type) && platform(entry);
    const linker = new FunctionLinker(this, item, unfixed);
    const entries = entriesOf(item.evidence.type);
    const operands = item.parameters.map(({ name, key, type }): Expr => key !== undefined && gives({ key, type }) ? { kind: "given", key, type } : { kind: "var", name });
    if (!entries.some((entry) => gives(entry)) && !operands.some((operand) => isGiven(operand))) {return linker.linked(item.name);}
    const evidence: Expr = { kind: "keyed", entries: entries.map((entry) => ({ key: entry.key, value: gives(entry) ? { kind: "given", key: entry.key, type: entry.type } : { kind: "slot", record: { kind: "var", name: item.evidence.name }, key: entry.key } })) };
    const call = linker.call({ kind: "call", aborts: true }, { item, types: item.typeParameters.map((name) => ({ kind: "var", name })), evidence, operands });
    return { ...item, body: [{ kind: "return", value: call }] };
  }
}

/**
 * Links a program statically: every function its exports reach, copied for the caps the platform gives, the caps its
 * withs install and the types its calls fix.
 * @param {Program} program The projected program.
 * @param {readonly string[]} exported The functions a host calls.
 * @param {Platform} platform Whether the platform itself gives an entry of an exported function's evidence.
 * @returns {Program} The linked program.
 */
const link = (program: Readonly<Program>, exported: readonly string[], platform: Platform): Program => ({
  ...program, functions: new Linker(program, exported).from(exported, platform), exports: new Map([...program.exports].filter(([, name]: readonly [string, string]) => exported.includes(name))),
});

export { link };
export type { Platform };
