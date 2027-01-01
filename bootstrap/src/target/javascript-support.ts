import { abortRuntime, catchRuntime, emptyRuntime, keyRuntime, matchRuntime } from "#src/target/javascript-control.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import { bounceRuntime } from "#src/target/javascript-bounces.ts";

// What a module's functions use of the code every module shares.
interface Uses {
  readonly bounces: boolean;
  readonly aborts: boolean;
  // An abort leaves the module, to the host.
  readonly escapes: boolean;
  readonly catches: boolean;
  readonly empty: boolean;
  readonly switches: boolean;
  readonly keys: boolean;
}

/**
 * The code a module's functions use.
 * @param {Annotation} annotate Writes the types of the code, when it is TypeScript.
 * @param {Uses} uses What they use.
 * @returns {readonly string[]} The definitions.
 */
export const supportRuntime = (annotate: Annotation, uses: Uses): readonly string[] => [
  ...uses.bounces ? [bounceRuntime(annotate)] : [],
  ...uses.aborts || uses.catches || uses.escapes ? [abortRuntime(annotate, uses.escapes)] : [],
  ...uses.catches ? [catchRuntime(annotate)] : [],
  ...uses.empty ? [emptyRuntime(annotate)] : [],
  ...uses.switches ? [matchRuntime(annotate)] : [],
  ...uses.keys ? [keyRuntime(annotate)] : [],
];
