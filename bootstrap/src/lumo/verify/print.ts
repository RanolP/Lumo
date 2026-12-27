/* oxlint-disable typescript/prefer-readonly-parameter-types -- a proof fills in the frames, facts and sorts it is given */
// A term as the Lumo a reader would write for it.
import type { Context } from "#src/lumo/verify/context.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";

const operators = { equal: "===", implies: "->", less: "<", atMost: "<=", add: "+", subtract: "-", multiply: "*" } as const;

const data = (name: string): string => name.replace(/\[.*$/u, "").replace(/^.*\./u, "");

// oxlint-disable-next-line no-use-before-define -- a term holds terms
const list = (terms: readonly Term[], context: Context): string => terms.map((term) => print(term, context, true)).join(", ");

const constructed = ({ data: name, variant, args }: Extract<Term, { readonly kind: "construct" }>, context: Context): string => {
  if (name === "()") { return "()"; }
  const head = name.startsWith("(") ? "" : `${data(name)}.${variant}`;
  return args.length === 0 ? head : `${head}(${list(args, context)})`;
};

// A term that stands alone needs no parentheses; an operator's operand does.
const compound = (term: Exclude<Term, { readonly kind: "int" | "bool" | "apply" | "construct" | "field" | "not" }>, context: Context): string => {
  // oxlint-disable-next-line no-use-before-define -- a term holds terms
  const inner = (each: Term): string => print(each, context);
  if (term.kind === "and" || term.kind === "or") { return term.args.map((arg) => inner(arg)).join(term.kind === "and" ? " && " : " || "); }
  if (term.kind === "is") { return `${inner(term.arg)} is ${data(term.data)}.${term.variant}`; }
  if (!("left" in term)) { throw new Error("internal error: a term that is no operator was printed as one"); }
  return `${inner(term.left)} ${operators[term.kind]} ${inner(term.right)}`;
};

const negated = ({ arg }: Extract<Term, { readonly kind: "not" }>, context: Context, outer: boolean): string => {
  // oxlint-disable-next-line no-use-before-define -- a term holds terms
  if (arg.kind !== "equal") { return `!${print(arg, context)}`; }
  // oxlint-disable-next-line no-use-before-define -- a term holds terms
  const text = `${print(arg.left, context)} != ${print(arg.right, context)}`;
  return outer ? text : `(${text})`;
};

const print = (term: Term, context: Context, outer = false): string => {
  switch (term.kind) {
    case "int": { return String(term.value); }
    case "bool": { return `Bool.${String(term.value)}`; }
    case "apply": { return term.args.length === 0 ? context.nameOf(term.symbol) : `${context.nameOf(term.symbol)}(${list(term.args, context)})`; }
    case "construct": { return constructed(term, context); }
    case "field": { return `${print(term.arg, context)}.${term.field}`; }
    case "not": { return negated(term, context, outer); }
    case "and": case "or": case "equal": case "implies": case "less": case "atMost": case "add": case "subtract": case "multiply": case "is": { return outer ? compound(term, context) : `(${compound(term, context)})`; }
    default: { const exhaustive: never = term; return exhaustive; }
  }
};

export { print };
