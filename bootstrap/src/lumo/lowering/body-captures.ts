import type { BodyFacts, NodeCaptures } from "#src/lumo/lowering/capture-walk.ts";
import type { EffectReference } from "#src/syntax.ts";
import type { Expression } from "#src/lumo/typing/elaborated.ts";
import { Walk } from "#src/lumo/lowering/capture-walk.ts";
import { runtimeKey } from "#src/lumo/lowering/integers.ts";

// The captures of every expression of one function's body, worked out children first in one walk once the module's
// Functions' summaries are known; an expression the lowering builds itself is worked out when it asks.
const BodyCaptures = class {
  private readonly nodes = new Map<Expression, NodeCaptures>();
  private readonly facts: BodyFacts;
  public constructor(body: Expression, facts: BodyFacts) {
    this.facts = facts;
    new Walk(this.nodes, facts).visit(body);
  }
  public of(expression: Expression): NodeCaptures { return this.nodes.get(expression) ?? new Walk(new Map(), this.facts).visit(expression); }
  // Each requirement a value holds, and whether a closure made in place holds it: such a closure names it as the function it
  // Is made in does, while the rest are the handlers a call or a with builds in place, which do not outlive it.
  public held(expression: Expression): readonly { readonly effect: EffectReference; readonly inClosure: boolean }[] {
    const node = this.of(expression);
    const inClosures = new Set(node.closures.map((effect) => runtimeKey(effect)));
    return node.runtime.map((effect) => ({ effect, inClosure: inClosures.has(runtimeKey(effect)) }));
  }
  public heldOutsideClosures(expression: Expression): readonly EffectReference[] { return this.held(expression).flatMap(({ effect, inClosure }) => inClosure ? [] : [effect]); }
};
type BodyCaptureFacts = Readonly<InstanceType<typeof BodyCaptures>>;

export { BodyCaptures };
export type { BodyCaptureFacts };
