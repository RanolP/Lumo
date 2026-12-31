import type { Given } from "#src/lipir/given.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { typeText } from "#src/lipir/type-text.ts";

// The caps withs install that the linked program fixes (lipir.typ 정적 연결), by keys that say what their operations run.

// What a slot function's environment holds: a clause, or the cell of the caps its with requires.
type Held = { readonly kind: "clause"; readonly code: string; readonly types: readonly Type[] } | { readonly kind: "required"; readonly caps: readonly Given[] };
interface Operation { readonly code: string; readonly types: readonly Type[]; readonly environment: readonly Held[] }
// `layers` counts the handlers its clauses reach through, one installed around another.
interface Installed { readonly operations: Readonly<ReadonlyMap<string, Operation>>; readonly layers: number }

const typesText = (types: readonly Type[]): string => types.map((type) => typeText(type)).join(",");
const heldKey = (held: Held): string => held.kind === "clause" ? `${held.code}[${typesText(held.types)}]` : `<${held.caps.map(({ key }) => key).join(",")}>`;

// The caps installed so far, by key.
class InstalledCaps {
  private readonly keys = new Map<string, string>();
  private readonly found = new Map<string, Installed>();

  public of(given: Readonly<Given>): Installed | undefined {
    return this.found.get(given.key);
  }

  public key(code: string): string {
    const key = this.keys.get(code) ?? `#${this.keys.size}`;
    this.keys.set(code, key);
    return key;
  }

  public add(key: string, installed: Readonly<Installed>): void {
    this.found.set(key, installed);
  }
}

export { InstalledCaps, heldKey, typesText };
export type { Held, Installed, Operation };
