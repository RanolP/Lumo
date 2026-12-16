import type { Comput, FunctionDeclaration, Type, Value } from "#src/syntax.ts";
import { mapComputChildren, mapValueChildren } from "#src/scope/traverse.ts";
import type { Mapper } from "#src/scope/traverse.ts";

// A checked assertion holds the type it stands for where it is written, which may hold the scopes the checker opens,
// Beside the type as written (typed.ts).
interface Written { readonly written?: Type }

const writtenValue = (node: Value & Written): Value => node.kind === "assertValue" && node.written !== undefined ? { kind: node.kind, loc: node.loc, value: node.value, type: node.written } : node;
const writtenComput = (node: Comput & Written): Comput => node.kind === "assertComput" && node.written !== undefined ? { kind: node.kind, loc: node.loc, value: node.value, type: node.written } : node;

const toWritten: Mapper = {
  value: ({ node }) => mapValueChildren(writtenValue(node), toWritten),
  comput: ({ node }) => mapComputChildren(writtenComput(node), toWritten),
};

/**
 * A checked function as a program writes it, each assertion at its written type, for a stage that hands it to the
 * checker again: a written type names values, where the checker's names the scopes it opened.
 * @param {FunctionDeclaration} declaration The checked function.
 * @returns {FunctionDeclaration} The function with its assertions' written types.
 */
export const writtenDeclaration = (declaration: FunctionDeclaration): FunctionDeclaration => ({ ...declaration, body: mapComputChildren(writtenComput(declaration.body), toWritten) });
