import type { CapabilityInstance, Loc } from "#src/syntax.ts";
import { structureId } from "#src/types/interning.ts";

// An instance a with installs: the with entry at its location and position among the with's entries, which keeps apart
// Entries at one location, as a lowering writes the impls one call needs, and the position the entry's handler type
// Lists the instance at.
interface Installation {
  readonly site: Loc;
  readonly entry: number;
  readonly index: number;
}

// Where an effect's evidence comes from: an instance a with installs, or what the enclosing function or thunk received
// For a capability variable, a named requirement's name or an unnamed one's instance. Only the projection names
// Evidence (lipir/evidence.ts).
type EvidenceSource =
  | { readonly kind: "installed"; readonly installation: Installation }
  | { readonly kind: "received"; readonly variable: CapabilityInstance };

// An installed instance's number, by its with entry's location, anchor among it, and position and its position in the handler type.
const installationId = ({ site, entry, index }: Readonly<Installation>): number => structureId("installation", [site.anchor ?? "", site.line, site.column, entry, index]);

export type { EvidenceSource, Installation };
export { installationId };
