import type { Comput, Loc, NameValue, Value } from "#src/syntax.ts";
import { LtirSyntaxError } from "#src/parse/syntax-error.ts";
import { isValue } from "#src/syntax.ts";

// The grammar parses values and computations as one term; each slot that admits only one of them checks it here.
const asValue = (term: Value | Comput, slot: string, loc: Loc): Value => {
  if (isValue(term)) {return term;}
  throw new LtirSyntaxError(loc, `expected a value for ${slot}, found a computation; bind it with 'let' first`);
};

const asComput = (term: Value | Comput, slot: string, loc: Loc): Comput => {
  if (!isValue(term)) {return term;}
  throw new LtirSyntaxError(loc, `expected a computation for ${slot}, found a value; write 'return <value>'`);
};

// Only a name is forced implicitly as a callee; the checker then requires it to name a global function.
const callee = (term: Value | Comput, loc: Loc): NameValue | Comput => {
  if (term.kind === "name" || !isValue(term)) {return term;}
  throw new LtirSyntaxError(loc, "only a global function name is forced implicitly; force a thunk with '{force f}(...)'");
};

export { asComput, asValue, callee };
