import type { Inline, Loc } from "#src/syntax.ts";

// `#[inline]`, `#[inline(always)]` and `#[inline(never)]`, as Rust's: a preference to inline the fn, a promise that every
// Direct call of it is inlined, or a refusal to inline it.
interface WrittenAttribute { readonly path: readonly string[]; readonly arguments: readonly string[]; readonly loc: Loc }

const inlineArguments: Readonly<Record<string, Inline | undefined>> = { always: "always", never: "never" };

// Whether the attribute is one of the inline attributes.
const isInline = (attribute: Readonly<WrittenAttribute>): boolean => attribute.path.join(".") === "inline";

// What one inline attribute asks: no arguments prefer inlining, always and never decide it.
const asked = (attribute: Readonly<WrittenAttribute>, fail: (loc: Loc, message: string) => never): Inline => {
  if (attribute.arguments.length === 0) { return "preferred"; }
  const inline = attribute.arguments.length === 1 ? inlineArguments[attribute.arguments.join("")] : undefined;
  return inline ?? fail(attribute.loc, "inline takes always or never: #[inline], #[inline(always)] or #[inline(never)]");
};

/**
 * The inline attribute a fn writes, if any.
 * @param {readonly WrittenAttribute[]} attributes The fn's attributes; the ones other than inline are not read.
 * @param {(loc: Loc, message: string) => never} fail Reports an error at a loc.
 * @returns {Inline | undefined} What the attribute asks, or undefined when the fn writes none.
 */
const inlineOf = (attributes: readonly WrittenAttribute[], fail: (loc: Loc, message: string) => never): Inline | undefined => {
  const written = attributes.filter((attribute) => isInline(attribute));
  const second = written.at(1);
  if (second !== undefined) { return fail(second.loc, "a fn takes one inline attribute"); }
  const first = written.at(0);
  return first === undefined ? undefined : asked(first, fail);
};

export { inlineOf, isInline };
export type { WrittenAttribute };
