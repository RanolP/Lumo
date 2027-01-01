// The parts of the LTIR and LMIR trees every conversion reads: tree accessors, names and tags, effects, and types.
import type { CapabilityInstance, EffectReference, Loc, OperationEntry, Pattern, Place } from "#src/syntax.ts";
import type { TreeChild, TreeNode, TreeToken } from "#src/stage0/tree.ts";
import type { WrittenBundleTypeEntry, WrittenCapabilityInstance, WrittenCapture, WrittenEffectReference, WrittenFunctionTypeParameter, WrittenType, WrittenTypeParameter } from "#src/stage0/written-type.ts";
import { placedEffect, placedInstance, placedType } from "#src/stage0/placed-type.ts";
import { LtirSyntaxError } from "#src/parse/syntax-error.ts";
import type { PlacedType } from "#src/stage0/placed-type.ts";
import { bug } from "#src/diagnostic.ts";
import { trivia } from "#src/stage0/tree.ts";

// What a conversion needs besides the node: every present token of the file in order, and where the input ends.
interface Context { readonly tokens: readonly TreeToken[]; readonly end: Loc }

// A type, and the captures of a trailing `at {…}` it leaves to the thunk or mu whose body it is.
interface Hoisted { readonly type: WrittenType; readonly captures: readonly WrittenCapture[] | undefined }

const fail = (loc: Loc, message: string): never => { throw new LtirSyntaxError(loc, message); };
const fields = (node: TreeNode, name: string): readonly TreeChild[] => node.children.filter((item) => item.field === name);
const nodes = (node: TreeNode, name: string): readonly TreeNode[] => fields(node, name).filter((item): item is TreeNode => item.type === "node");
const tokens = (node: TreeNode, name: string): readonly TreeToken[] => fields(node, name).filter((item): item is TreeToken => item.type === "token");
const child = (node: TreeNode, name: string): TreeNode | undefined => nodes(node, name).at(0);
const token = (node: TreeNode, name: string): TreeToken | undefined => tokens(node, name).at(0);
const need = <Item>(item: Item | undefined): Item => item ?? bug({ line: 1, column: 1 }, "the stage0 tree lacks a part its grammar requires");
const text = (node: TreeNode, name: string): string => need(token(node, name)).text;
const present = (item: TreeChild): item is TreeToken => item.type === "token" && !item.missing && !trivia.has(item.kind);
const flat = (node: TreeNode): readonly TreeToken[] => node.children.flatMap((item) => item.type === "node" ? flat(item) : [item].filter((entry): entry is TreeToken => present(entry)));

// The loc of the token after a node, where the old parser's cursor stood once it had read the node.
const after = (context: Context, node: TreeNode): Loc => {
  const last = need(flat(node).at(-1));
  return context.tokens.find((item) => item.at > last.at)?.loc ?? context.end;
};

// A tag's text; inside a delimiter of two or more backticks, one space at each end is padding when both ends have one.
const tagText = (open: string, rest: TreeNode): string => {
  const value = nodes(rest, "parts").map((part) => text(part, "text")).join("");
  return open.length > 1 && /^ .* $/su.test(value) ? value.slice(1, -1) : value;
};
const tag = (node: TreeNode): string => tagText(text(node, "open"), need(child(node, "rest")));
const valueName = (node: TreeNode): TreeToken => need(token(node, "name"));
const source = (node: TreeNode): { readonly source?: string } => {
  const written = child(node, "source");
  return written === undefined ? {} : { source: tag(written) };
};
const named = (node: TreeNode): { readonly name: string; readonly source?: string } => ({ name: text(node, "name"), ...source(node) });

const typeParameter = (node: TreeNode): WrittenTypeParameter => {
  const name = need(token(node, "name"));
  const kind = child(node, "kind");
  return { name: name.text, kindAnnotation: kind === undefined ? undefined : flat(kind).map((item) => item.text).join(" "), ...source(node), loc: name.loc };
};
const typeParameters = (node: TreeNode | undefined): readonly WrittenTypeParameter[] => node === undefined ? [] : nodes(node, "parameters").map((item) => typeParameter(item));

// A cap name with its type arguments; `args` is present only when `[…]` is written.
const instance = (context: Context, node: TreeNode): WrittenCapabilityInstance => {
  const name = need(token(node, "name"));
  if (name.text === "Abort") { fail(name.loc, "Abort is a builtin capability; mark an operation that may abort with fn! instead of listing Abort"); }
  const written = child(node, "arguments");
  // eslint-disable-next-line no-use-before-define -- types and capability instances nest in each other
  return written === undefined ? { capability: name.text, loc: name.loc } : { capability: name.text, args: nodes(written, "arguments").map((item) => type(context, item)), loc: name.loc };
};

const effect = (context: Context, node: TreeNode): WrittenEffectReference => {
  if (node.kind === "capability_ref") { return { kind: "capability", ...instance(context, node) }; }
  const name = need(token(node, "name"));
  return { kind: "capability", name: name.text, ...instance(context, need(child(node, "capability"))), loc: name.loc };
};
const effects = (context: Context, node: TreeNode | undefined): readonly WrittenEffectReference[] => node === undefined ? [] : nodes(node, "effects").map((item) => effect(context, item));

const typeEntry = (context: Context, entry: TreeNode): WrittenBundleTypeEntry => {
  const written = need(child(entry, "tag"));
  // eslint-disable-next-line no-use-before-define -- types nest
  return { tag: tag(written), type: type(context, need(child(entry, "type_"))), loc: written.loc };
};
const typeEntries = (context: Context, node: TreeNode, name: string): readonly WrittenBundleTypeEntry[] => nodes(node, name).map((entry) => typeEntry(context, entry));

// `A | B | C` as one flat union of its items.
const unionItems = (node: TreeNode): readonly TreeNode[] => node.kind === "type_infix" ? [need(child(node, "lhs")), need(child(node, "rhs"))].flatMap((item) => unionItems(item)) : [node];

const handlerCapabilities = (context: Context, node: TreeNode): readonly WrittenCapabilityInstance[] => {
  const rest = child(node, "rest");
  return [instance(context, need(child(node, "first"))), ...rest === undefined ? [] : handlerCapabilities(context, rest)];
};

const plain = (type: WrittenType): Hoisted => ({ type, captures: undefined });

// `hoisting` says this node is the body of a thunk or mu, which takes a trailing `at {…}` for itself.
// eslint-disable-next-line no-use-before-define -- types nest
const inner = (context: Context, node: TreeNode, hoisting: boolean): Hoisted => typed(context, node, hoisting);
// eslint-disable-next-line no-use-before-define -- types nest
const outer = (context: Context, node: TreeNode): WrittenType => type(context, node);

// A function type's parameter: its type, after the name its captures use or a tag of the name the program wrote.
const functionParameter = (context: Context, node: TreeNode): WrittenFunctionTypeParameter => {
  const name = token(node, "name")?.text;
  const written = child(node, "source");
  return { ...name === undefined ? {} : { name }, ...written === undefined ? {} : { source: tag(written) }, type: outer(context, need(child(node, "type_"))) };
};

// `fn {E} (A) -> R`; the result's trailing captures belong to an enclosing thunk or mu when there is one.
const functionType = (context: Context, node: TreeNode, hoisting: boolean): Hoisted => {
  const result = inner(context, need(child(node, "result")), hoisting);
  const parameters = nodes(node, "parameters").map((written) => functionParameter(context, written));
  return { type: { kind: "function", aborts: token(node, "aborts") !== undefined, effects: effects(context, child(node, "effects")), parameters, result: result.type, loc: node.loc }, captures: result.captures };
};

const returnType = (context: Context, node: TreeNode, hoisting: boolean): Hoisted => {
  const value = inner(context, need(child(node, "value")), hoisting);
  return { type: { kind: "return", value: value.type, loc: node.loc }, captures: value.captures };
};

// A thunk has no effect set of its own: the set written before a function type is that function's.
const thunkType = (context: Context, node: TreeNode): WrittenType => {
  const aborts = token(node, "aborts") !== undefined;
  const written = effects(context, child(node, "effects"));
  const body = inner(context, need(child(node, "body")), true);
  const computation = body.type;
  if (aborts && computation.kind !== "return") { fail(node.loc, "thunk! is written only before 'return T'; a thunk holding a function is written 'thunk fn! ...'"); }
  const moved = computation.kind === "function" && computation.effects.length === 0 && written.length > 0;
  return { kind: "thunk", aborts, effects: moved ? [] : written, computation: moved ? { ...computation, effects: written } : computation, captures: body.captures ?? [], loc: node.loc };
};

const muType = (context: Context, node: TreeNode, hoisting: boolean): Hoisted => {
  const body = inner(context, need(child(node, "body")), true);
  const mu: WrittenType = { kind: "mu", name: text(node, "name"), body: body.type, loc: node.loc };
  if (body.captures === undefined) { return plain(mu); }
  return hoisting ? { type: mu, captures: body.captures } : plain({ ...mu, captures: body.captures });
};

const forallType = (context: Context, node: TreeNode): WrittenType => {
  const written = need(child(node, "body"));
  const body = outer(context, written);
  if (body.kind !== "function") { fail(after(context, written), "forall must quantify a function type"); }
  return { kind: "forall", parameters: nodes(node, "parameters").map((item) => typeParameter(item)), body, loc: node.loc };
};

// Only a name, tag, tuple, union, mu, thunk or handler type carries captures.
const capture = (type: WrittenType, captures: readonly WrittenCapture[], at: Loc): WrittenType => {
  if (type.kind === "bundle" || type.kind === "forall" || type.kind === "function" || type.kind === "return") { return fail(at, "expected the end of the type, found 'at'"); }
  return { ...type, captures };
};

// A capture names a capability variable as a capability does, or a value by its LTIR number.
const writtenCapture = (context: Context, node: TreeNode): WrittenCapture => {
  if (node.kind !== "value_capture") { const { capability, ...given } = instance(context, node); return { kind: "variable", name: capability, ...given }; }
  const name = need(token(node, "name"));
  return { kind: "variable", name: name.text, loc: name.loc };
};

// `T at {x}`: a thunk or handler type takes the captures itself; inside a thunk's or mu's body they go to it.
const capturesType = (context: Context, node: TreeNode, hoisting: boolean): Hoisted => {
  const operand = need(child(node, "operand"));
  const captures = nodes(need(child(node, "tail")), "captures").map((item) => writtenCapture(context, item));
  const at = need(token(node, "op")).loc;
  const converted = inner(context, operand, hoisting).type;
  // The grammar repeats the `at` row. A second list is only a thunk body's, after a thunk or handler type's own.
  if (operand.kind === "type_postfix" && !(hoisting && (converted.kind === "thunk" || converted.kind === "handler"))) { return fail(at, "expected the end of the type, found 'at'"); }
  if (operand.kind === "thunk_type" || operand.kind === "handler_type") { return plain(capture(converted, captures, at)); }
  // A thunk or handler type that already has its captures takes no second `at`.
  return hoisting ? { type: converted, captures } : plain(converted.kind === "thunk" || converted.kind === "handler" ? fail(at, "expected the end of the type, found 'at'") : capture(converted, captures, at));
};

const unionType = (context: Context, node: TreeNode, hoisting: boolean): Hoisted => {
  const items = unionItems(node).map((item) => inner(context, item, hoisting));
  return { type: { kind: "union", items: items.map((item) => item.type), loc: need(items.at(0)).type.loc }, captures: items.findLast((item) => item.captures !== undefined)?.captures };
};

const namedType = (context: Context, node: TreeNode): WrittenType => {
  const written = child(node, "arguments");
  return { kind: "name", name: text(node, "name"), args: written === undefined ? [] : nodes(written, "arguments").map((item) => outer(context, item)), loc: node.loc };
};

// `(A, `name`: B, priv C)`: the labels and the priv marks only where some element writes one.
const tupleType = (context: Context, node: TreeNode): WrittenType => {
  const elements = nodes(node, "elements");
  const items = elements.map((item) => outer(context, need(child(item, "type_"))));
  const labels = elements.map((item) => {
    const label = child(item, "label");
    return label === undefined ? undefined : tag(label);
  });
  const hidden = elements.map((item) => token(item, "private") !== undefined);
  return { kind: "tuple", items, ...(labels.every((label) => label === undefined) ? {} : { labels }), ...(hidden.includes(true) ? { hidden } : {}), loc: node.loc };
};

const tagType = (context: Context, node: TreeNode): WrittenType => {
  const written = child(node, "arguments");
  const args = written === undefined ? [] : nodes(written, "arguments").map((item) => outer(context, item));
  return { kind: "tag", value: tag(need(child(node, "tag"))), ...(args.length === 0 ? {} : { args }), loc: node.loc };
};

const handlerType = (context: Context, node: TreeNode): WrittenType => ({
  kind: "handler",
  result: outer(context, need(child(node, "result"))),
  effects: effects(context, child(node, "effects")),
  capabilities: handlerCapabilities(context, need(child(node, "capabilities"))),
  captures: [],
  loc: node.loc,
});

const simpleType = (context: Context, node: TreeNode): WrittenType => {
  switch (node.kind) {
    case "tag_type": { return tagType(context, node); }
    case "never_type": { return { kind: "name", name: "!", args: [], loc: node.loc }; }
    case "tuple_type": { return tupleType(context, node); }
    case "named_type": { return namedType(context, node); }
    case "bundle_type": { return { kind: "bundle", entries: typeEntries(context, node, "entries"), loc: node.loc }; }
    case "handler_type": { return handlerType(context, node); }
    case "forall_type": { return forallType(context, node); }
    case "thunk_type": { return thunkType(context, node); }
    default: { return bug(node.loc, `no LTIR type is a ${node.kind}`); }
  }
};

const typed = (context: Context, node: TreeNode, hoisting: boolean): Hoisted => {
  switch (node.kind) {
    case "type_postfix": { return capturesType(context, node, hoisting); }
    case "type_infix": { return unionType(context, node, hoisting); }
    case "fn_type": { return functionType(context, node, hoisting); }
    case "return_type": { return returnType(context, node, hoisting); }
    case "mu_type": { return muType(context, node, hoisting); }
    default: { return plain(simpleType(context, node)); }
  }
};

// The type a node writes, outside any thunk's or mu's body.
const type = (context: Context, node: TreeNode): WrittenType => typed(context, node, false).type;

const readType = (context: Context, node: TreeNode): PlacedType => placedType(type(context, node));
const readInstance = (context: Context, node: TreeNode): CapabilityInstance & Place => placedInstance(instance(context, node));
const readEffects = (context: Context, node: TreeNode | undefined): readonly (EffectReference & Place)[] => effects(context, node).map((item) => placedEffect(item));
const readEntries = (context: Context, node: TreeNode, name: string): readonly OperationEntry[] => typeEntries(context, node, name).map(({ tag: name_, loc, type: written }) => { const { type: entry, place } = placedType(written); return { tag: name_, loc, type: entry, place }; });

const pattern = (node: TreeNode): Pattern => {
  switch (node.kind) {
    case "tag_pattern": { return { kind: "tagPattern", value: tag(need(child(node, "tag"))), loc: node.loc }; }
    case "tuple_pattern": { return { kind: "tuplePattern", items: nodes(node, "items").map((item) => pattern(item)), loc: node.loc }; }
    default: {
      const name = valueName(need(child(node, "name")));
      return { kind: "capturePattern", name: name.text, loc: name.loc };
    }
  }
};

export { child, fail, flat, named, need, nodes, pattern, tag, tagText, text, token, tokens, readEffects, readEntries, readInstance, readType, typeParameters, valueName };
export type { Context };
