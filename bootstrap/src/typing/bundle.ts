import type { Checker, ComputRule, Elaborated } from "#src/typing/elaboration.ts";
import { collect, notTail } from "#src/typing/elaboration.ts";
import type { BundleEntry } from "#src/syntax.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { TypedBundleEntry } from "#src/typing/typed.ts";
import { fail } from "#src/diagnostic.ts";
import { made } from "#src/syntax.ts";
import { normalize } from "#src/types/normalize.ts";

const elaborateEntry = (entry: BundleEntry, context: CheckContext, checker: Checker): Elaborated<TypedBundleEntry> => {
  const value = checker.comput(entry.value, { context, hint: undefined, tail: notTail });
  const normalized = normalize(checker.environment.aliases, value.term.type);
  if (normalized.kind !== "function" && normalized.kind !== "forall") {fail(entry.loc, "bundle entries must be functions");}
  return { term: { ...entry, value: value.term }, demand: value.demand };
};

const elaborateBundle: ComputRule<"bundle"> = (expression) => ({ context }, checker) => {
  const entries = collect(expression.entries.map((entry) => elaborateEntry(entry, context, checker)));
  return {
    term: { ...expression, entries: entries.term, type: made({ kind: "bundle", entries: entries.term.map(({ tag, value }) => ({ tag, type: value.type })) }) },
    demand: entries.demand,
  };
};

const elaborateBundleAccess: ComputRule<"bundleAccess"> = (expression) => ({ context }, checker) => {
  const bundle = checker.comput(expression.bundle, { context, hint: undefined, tail: notTail });
  const source = normalize(checker.environment.aliases, bundle.term.type);
  if (source.kind !== "bundle") {fail(expression.loc, "bundle access requires a bundle computation");}
  const entry = source.entries.find(({ tag }) => tag === expression.tag);
  if (entry === undefined) {fail(expression.loc, `bundle has no '${expression.tag}' entry`);}
  return { term: { ...expression, bundle: bundle.term, type: entry.type }, demand: bundle.demand };
};

export { elaborateBundle, elaborateBundleAccess };
