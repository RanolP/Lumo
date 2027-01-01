import type { Cases } from "#src/syntax.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { dispatch } from "#src/syntax.ts";

// Which type arguments a copy of a function may be made for (lipir.typ 정적 연결).

// Handlers installed around each other without end ask for copies without end: past this many layers a call keeps the
// Shared code, which its evidence serves. Polymorphic recursion, which asks the same of type arguments, is polymorphic.ts's.
const deepest = 12;

// Reading a type recurses through its case table, so the table and the methods that dispatch to it live together.
class TypeReader {
  // The types inside a type, and the names it binds in them.
  private readonly parts: Cases<Type, { readonly inside: readonly Type[]; readonly binds?: readonly string[] }> = {
    int: () => ({ inside: [] }),
    float: () => ({ inside: [] }),
    builtin: () => ({ inside: [] }),
    never: () => ({ inside: [] }),
    tag: () => ({ inside: [] }),
    var: () => ({ inside: [] }),
    named: (type) => ({ inside: type.args }),
    cap: (type) => ({ inside: type.args }),
    record: (type) => ({ inside: type.items }),
    union: (type) => ({ inside: type.items }),
    cell: (type) => ({ inside: [type.body], binds: type.name === undefined ? [] : [type.name] }),
    keyed: (type) => ({ inside: type.entries.map((entry) => entry.type) }),
    fn: (type) => ({ inside: [type.evidence, ...type.parameters, type.result] }),
    forall: (type) => ({ inside: [type.body], binds: type.parameters }),
    boundary: (type) => ({ inside: [type.value] }),
    hole: (type) => ({ inside: [type.value] }),
    token: (type) => ({ inside: [type.cell] }),
  };

  public closed(type: Type, bound: readonly string[]): boolean {
    if (type.kind === "var") {return bound.includes(type.name);}
    const { inside, binds = [] } = dispatch(type, this.parts);
    return inside.every((item) => this.closed(item, [...bound, ...binds]));
  }
}

const reader = new TypeReader();

// Whether a type names no type parameter, so that a copy may be made for it.
const closed = (type: Type): boolean => reader.closed(type, []);

export { closed, deepest };
