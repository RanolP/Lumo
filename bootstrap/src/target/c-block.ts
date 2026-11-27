import type { TypedComput, TypedValue } from "#src/typing/typed.ts";

type Term = TypedValue | TypedComput;
type TermOf<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;

// A join point compiles to a label; a jump assigns its arguments to the parameter variables and jumps there.
interface LoopTarget { readonly label: string; readonly parameters: readonly string[] }

// What every term of one program shares: fresh C identifiers, the number of every tag, the C name of every global function, and the term emitter itself, so the emitters of nested terms recurse through it.
interface CProgram {
  readonly fresh: (prefix: string) => string;
  readonly tags: Readonly<ReadonlyMap<string, number>>;
  readonly functions: Readonly<ReadonlyMap<string, string>>;
  readonly emitTerm: (node: Term, scope: CScope) => Emitted;
}

// Where a term is emitted: the C variable of each visible name and join, and the label an abort jumps to inside a with body.
// Without an abort label the enclosing C function returns the abort.
interface CScope {
  readonly program: CProgram;
  readonly environment: Readonly<ReadonlyMap<string, string>>;
  readonly loops: Readonly<ReadonlyMap<string, LoopTarget>>;
  readonly abortLabel?: string;
}

// C statements in order, with the top-level C functions their closures need.
interface Fragment { readonly lines: readonly string[]; readonly definitions: readonly string[] }
// A fragment whose statements leave the term's result in the C expression `value`.
interface Emitted extends Fragment { readonly value: string }

// Statements that bind names, and the scope in which those names are visible.
interface Binding { readonly fragment: Fragment; readonly scope: CScope }

// Collects one block's statements; each emitter owns its own writer and returns what it wrote.
interface Writer {
  readonly line: (...text: readonly string[]) => void;
  readonly append: (fragment: Fragment, indent?: string) => void;
  readonly take: (emitted: Emitted) => string;
  readonly define: (...definitions: readonly string[]) => void;
  readonly fragment: () => Fragment;
  readonly done: (value: string) => Emitted;
}

const writer = (): Writer => {
  const lines: string[] = [];
  const definitions: string[] = [];
  const append = (fragment: Fragment, indent = ""): void => {
    lines.push(...fragment.lines.map((line) => `${indent}${line}`));
    definitions.push(...fragment.definitions);
  };
  return {
    line: (...text): void => { lines.push(...text); },
    append,
    take: (emitted): string => {
      append(emitted);
      return emitted.value;
    },
    define: (...text): void => { definitions.push(...text); },
    fragment: () => ({ lines, definitions }),
    done: (value) => ({ lines, definitions, value }),
  };
};

const sequence = (...fragments: readonly Fragment[]): Fragment => ({ lines: fragments.flatMap(({ lines }) => lines), definitions: fragments.flatMap(({ definitions }) => definitions) });

// Every C function of the program has this signature, so any closure can be called through lumo_call.
const functionHead = (name: string): string => `static LumoResult ${name}(LumoValue capabilities, const LumoValue *captures, size_t boundary, size_t argc, LumoValue *argv)`;

// The C variable holding the abort a call or an abort term propagates.
const abortResult = "lumo_abort_result";

const tagNumber = (program: CProgram, tag: string): number => {
  const found = program.tags.get(tag);
  if (found === undefined) {throw new Error(`internal error: tag '${tag}' was not numbered before C emission`);}
  return found;
};

const bind = (scope: CScope, name: string, value: string): CScope => ({ ...scope, environment: new Map([...scope.environment, [name, value]]) });

// A temporary is declared zeroed before it is assigned.
const temporary = (scope: CScope, prefix: string): Emitted => {
  const name = scope.program.fresh(prefix);
  return { lines: [`LumoValue ${name} = 0;`], definitions: [], value: name };
};

const assigned = (scope: CScope, prefix: string, initializer: string): Emitted => {
  const declared = temporary(scope, prefix);
  return { ...declared, lines: [...declared.lines, `${declared.value} = ${initializer};`] };
};

const propagate = (scope: CScope, indent: string): string => scope.abortLabel === undefined ? `${indent}return ${abortResult};` : `${indent}goto ${scope.abortLabel};`;

// Releases the names an abort leaves behind on its way out.
const dropOwed = (names: readonly string[] | undefined, scope: CScope, indent: string): string[] => (names ?? []).map((name) => {
  const value = scope.environment.get(name);
  if (value === undefined) {throw new Error(`internal error: unwind name '${name}' is not bound`);}
  return `${indent}lumo_drop(${value});`;
});

export { abortResult, assigned, bind, dropOwed, functionHead, propagate, sequence, tagNumber, temporary, writer };
export type { Binding, CProgram, CScope, Emitted, Fragment, LoopTarget, Term, TermOf };
