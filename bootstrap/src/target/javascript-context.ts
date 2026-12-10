import type { TypedComput, TypedFunctionDeclaration } from "#src/typing/typed.ts";
import { contextSites, lastOf, loopName } from "#src/lowering/tail-loops.ts";
import type { Comput } from "#src/syntax.ts";
import type { ContextSite } from "#src/lowering/tail-loops.ts";

type Let = Extract<TypedComput, { readonly kind: "let" }>;
type Jump = Extract<TypedComput, { readonly kind: "jump" }>;

// A function that fills constructor contexts in place: its context sites by their self call, and the variables holding
// The cell its result starts in and the cell and index of the hole the next round fills.
interface TailContext { readonly sites: Readonly<ReadonlyMap<Comput, ContextSite>>; readonly root: string; readonly holder: string; readonly slot: string }

/**
 * A function's body as statements that return its result. With context sites, the result is the cell the first one
 * built, and the value the last round returns fills the last hole.
 * @param {TypedFunctionDeclaration} declaration The function.
 * @param {(prefix: string) => string} id Makes fresh JavaScript names.
 * @param {(context?: TailContext) => string} emit Emits the body as an expression, in the function's tail context.
 * @returns {string} The statements.
 */
const contextBody = ({ body, ...self }: TypedFunctionDeclaration, id: (prefix: string) => string, emit: (context?: TailContext) => string): string => {
  const sites = contextSites(body, self);
  if (sites.size === 0) {return `return ${emit()};`;}
  const [root, holder, slot, value] = [id("root"), id("holder"), id("slot"), id("value")];
  return `let ${root}, ${holder}, ${slot}; const ${value} = ${emit({ sites, root, holder, slot })}; if (${holder} === undefined) { return ${value}; } ${holder}[${slot}] = ${value}; return ${root};`;
};

// The site of a let in tail position, if it holds one. Lets before its self call float out ahead of it: their binders
// Never shadow a name the cell uses.
const siteOf = (node: Let, context: TailContext | undefined): { readonly floated: TypedComput } | { readonly site: ContextSite; readonly call: Extract<TypedComput, { readonly kind: "call" }> } | undefined => {
  const site = context?.sites.get(lastOf(node.value));
  if (site === undefined) {return undefined;}
  if (node.value.kind === "let") {return { floated: { ...node.value, body: { ...node, value: node.value.body }, type: node.type } };}
  if (node.value.kind !== "call") {throw new Error("internal error: a context site without its call");}
  return { site, call: node.value };
};

// A context site builds its cell with the hole empty, stores it in the current hole and makes its slot the next hole,
// Then jumps to the next round with the self call's arguments.
const contextLink = (context: TailContext | undefined, { cell, built, site }: { readonly cell: string; readonly built: string; readonly site: ContextSite }): string => {
  if (context === undefined) {throw new Error("internal error: a context site outside its function");}
  const { root, holder, slot } = context;
  return `const ${cell} = ${built}; if (${holder} === undefined) { ${root} = ${cell}; } else { ${holder}[${slot}] = ${cell}; } ${holder} = ${cell}; ${slot} = ${site.hole};`;
};
const selfJump = (node: Let, call: Extract<TypedComput, { readonly kind: "call" }>): Jump => ({ kind: "jump", loc: node.loc, name: loopName, arguments: call.arguments, type: node.type });

export { contextBody, contextLink, selfJump, siteOf };
export type { TailContext };
