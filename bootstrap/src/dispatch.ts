// A table of handlers, one for each kind of a union of nodes.
interface Kinded { readonly kind: string }

// One handler per node kind; the mapped type makes a table that misses a kind fail to compile.
export type Cases<Union extends Kinded, Result> = { readonly [Kind in Union["kind"]]: (node: Extract<Union, { readonly kind: Kind }>) => Result };

export const dispatch = <Union extends Kinded, Kind extends Union["kind"], Result>(node: Extract<Union, { readonly kind: Kind }>, cases: Pick<Cases<Union, Result>, Kind>): Result => cases[node.kind](node);

