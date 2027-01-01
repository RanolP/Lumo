import type { Annotation } from "#src/target/javascript-types.ts";

// The code of the holders of a value (javascript-counts.ts), which a module that counts any has.

// A holder that never drops, and the count past which one holds.
const forever = 1_073_741_824;
const half = 536_870_912;

/**
 * The counts themselves: each is a private field on the object it counts, which no one else sees. An object without one has
 * one holder, unless JavaScript holds it frozen. A function value's count also ends what it closes over.
 * @param {Annotation} annotate Writes the types of the code, when it is TypeScript.
 * @returns {string} The definitions.
 */
const countRuntime = (annotate: Annotation): string => {
  const any = annotate(() => ": any");
  return `const $ltir_nothing = ()${annotate(() => ": void")} => {};
class $ltir_Given { constructor(value${any}) { return value; } }
// A count no one else sees, on the object itself; an object without one has one holder, unless JavaScript holds it frozen.
class $ltir_Count extends $ltir_Given {
  #count = 2;
  #end${annotate(() => ": () => void")} = $ltir_nothing;
  static closure(value${any}, end${annotate(() => ": () => void")})${any} { new $ltir_Count(value); value.#count = 1; value.#end = end; return value; }
  static dupClosure(value${any})${any} { if (typeof value === "function" && #count in value) { value.#count += 1; } return value; }
  static dropClosure(value${any})${any} { if (typeof value === "function" && #count in value) { value.#count -= 1; if (value.#count === 0) { value.#end(); } } return value; }
  static heldClosure(value${any})${any} { if (typeof value === "function" && #count in value) { value.#count = ${forever}; } return value; }
  static dup(value${any})${any} { if (typeof value !== "object") { return value; } if (#count in value) { value.#count += 1; } else if (Object.isExtensible(value)) { new $ltir_Count(value); } return value; }
  static alone(value${any})${annotate(() => ": boolean")} { return typeof value !== "object" || (#count in value ? value.#count === 1 : Object.isExtensible(value)); }
  static last(value${any})${annotate(() => ": boolean")} { if ($ltir_Count.alone(value)) { return true; } if (#count in value) { value.#count -= 1; } return false; }
  static shared(value${any})${annotate(() => ": boolean")} { return #count in value ? value.#count >= ${half} : !Object.isExtensible(value); }
  static held(value${any})${any} { $ltir_Count.dup(value); if (typeof value === "object" && #count in value) { value.#count = ${forever}; } return value; }
  static frozen(value${any})${any} { if (#count in value) { value.#count = ${forever}; } return Object.freeze(value); }
}
let $ltir_depth = 0;
const $ltir_after = (value${any}, _dropped${any})${any} => value;
const $ltir_unroll = (cell${any}, dup${any})${any} => $ltir_Count.last(cell) ? cell : dup(cell);
`;
};

/**
 * What gives a value of an unknown type, and all it holds, a holder that never drops. A tuple is an array too, which nothing
 * tells from a Vec, so what an array holds is given a holder as well, once.
 * @param {Annotation} annotate Writes the types of the code, when it is TypeScript.
 * @returns {string} The definitions.
 */
const shareRuntime = (annotate: Annotation): string => {
  const any = annotate(() => ": any");
  return `let $ltir_sharing${annotate(() => ": any[] | undefined")};
function $ltir_share(value${any})${any} {
  if (typeof value !== "object" && typeof value !== "function" || value === null) { return value; }
  if ($ltir_sharing !== undefined) { $ltir_sharing.push(value); return value; }
  $ltir_sharing = [value];
  for (const item of $ltir_sharing) {
    if (typeof item === "function") { $ltir_Count.heldClosure(item); }
    else if (Array.isArray(item)) { if (!$ltir_Count.shared(item)) { $ltir_Count.held(item); for (const part of item) { $ltir_share(part); } } }
    else if (item.$ltir_share !== undefined) { item.$ltir_share(); }
    else if (Object.getPrototypeOf(item) === Object.prototype) { for (const part of Object.values(item)) { if (typeof part === "function") { $ltir_Count.heldClosure(part); } } }
  }
  $ltir_sharing = undefined;
  return value;
}
`;
};

export { countRuntime, shareRuntime };
