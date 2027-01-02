// The stages after optimization, each a query for each function (tooling.typ, 질의 목록): the optimized LMIR checked again
// And lowered to LTIR; and the LTIR checked, its self tail calls turned into loops, and what each abort owes. A stage checks one function against the program's signatures, type aliases and caps, so a function's key is
// The function, the part of them it can see (as the LMIR check's key), and which names in it are globals, the only ones
// The stage asks about. Locs are in the key, since the value keeps them; they are anchored, so lines moving elsewhere
// Leave them as they were.
import type { FunctionDeclaration, Program } from "#src/syntax.ts";
import { fromJson, toJson } from "#src/lumo/cache-json.ts";
import type { Environment } from "#src/typing/context.ts";
import type { Queries } from "#src/query.ts";
import type { TypedFunctionDeclaration } from "#src/typing/typed.ts";
import { checkFunctions } from "#src/typing/functions.ts";
import { environmentOf } from "#src/typing/program.ts";
import { stringsIn } from "#src/strings-in.ts";
import { validateSsaNames } from "#src/scope/ssa.ts";
import { visible } from "#src/typing/function-cache.ts";

// What a stage does to one checked function, given the globals it names, the program's type aliases, and the stage's
// Check, for a function it rewrites.
type After<Out> = (typed: Readonly<TypedFunctionDeclaration>, scene: Readonly<{ readonly globals: Readonly<ReadonlySet<string>>; readonly aliases: Readonly<Environment["aliases"]>; readonly checked: (declaration: Readonly<FunctionDeclaration>) => TypedFunctionDeclaration }>) => Out;

interface Stage<Out> {
  readonly kind: string;
  // Whether the stage checks LMIR, or LTIR, whose names must also be bound once.
  readonly lmir: boolean;
  readonly after: After<Out>;
}

const isFunction = (value: unknown): value is FunctionDeclaration & TypedFunctionDeclaration => typeof value === "object" && value !== null && "kind" in value && value.kind === "functionDeclaration";

// One function through a stage, a query.
const staged = <Out extends FunctionDeclaration | TypedFunctionDeclaration>(stage: Stage<Out>, scene: Readonly<{ readonly environment: Readonly<Environment>; readonly globals: Readonly<ReadonlySet<string>>; readonly queries: Queries }>, declaration: Readonly<FunctionDeclaration>): Out => {
  const globals = new Set([...stringsIn(declaration)].filter((name) => scene.globals.has(name)));
  const named = toJson({ declaration, visible: visible(scene.environment, declaration), globals: [...globals].toSorted() });
  return scene.queries.run({
    kind: stage.kind, key: scene.queries.hash(named), encode: toJson,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a stage's kind names one kind of value
    decode: (text) => { const value: unknown = fromJson(text); return isFunction(value) ? value as Out : undefined; },
    compute: () => {
      const checked = (function_: Readonly<FunctionDeclaration>): TypedFunctionDeclaration => {
        if (!stage.lmir) { validateSsaNames(function_, globals); }
        const typed = checkFunctions(scene.environment, [function_]).get(function_);
        if (typed === undefined) { throw new Error(`internal error: ${function_.name} was not checked`); }
        return typed;
      };
      return stage.after(checked(declaration), { globals, aliases: scene.environment.aliases, checked });
    },
  });
};

/**
 * A program through a stage: each of its functions, a query, and its other declarations as they are.
 * @param {Stage} stage - The stage.
 * @param {Program} program - The program.
 * @param {Queries} queries - The handler.
 * @returns {object} The program's declarations after the stage.
 */
const throughStage = <Out extends FunctionDeclaration | TypedFunctionDeclaration>(stage: Stage<Out>, program: Program, queries: Queries): { readonly declarations: readonly (Out | Exclude<Program["declarations"][number], FunctionDeclaration>)[] } => {
  const { environment } = environmentOf(program, stage.lmir);
  const scene = { environment, globals: new Set(environment.functions.keys()), queries };
  return { declarations: program.declarations.map((declaration) => (declaration.kind === "functionDeclaration" ? staged(stage, scene, declaration) : declaration)) };
};

export { throughStage };
export type { Stage };
