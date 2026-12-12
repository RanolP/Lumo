import type { Graph, Of, Program } from "#src/optimize/rules/graph.ts";
import { capabilityHead, nodeChildren } from "#src/optimize/language.ts";
import type { AppliedId } from "#src/egraph/egraph.ts";
import type { OptNode } from "#src/optimize/language.ts";
import { nodesOf } from "#src/optimize/rules/graph.ts";

// Nodes whose capabilities resolve somewhere this walk cannot see.
const opaque: ReadonlySet<string> = new Set(["force", "bundle", "bundleAccess", "handler"]);

// Whether some representative of the class runs without resolving any of the given capabilities by written form.
class AmbientUse {
  readonly #graph: Graph;
  readonly #program: Program;
  readonly #heads: ReadonlySet<string>;
  readonly #memo = new Map<number, boolean>();

  public constructor(graph: Graph, program: Program, heads: Readonly<ReadonlySet<string>>) {
    this.#graph = graph;
    this.#program = program;
    this.#heads = heads;
  }

  #names(heads: readonly string[]): boolean {
    return heads.some((head) => this.#heads.has(capabilityHead(head)));
  }

  #performs(node: Readonly<OptNode>, source: Readonly<Of<"perform">>): boolean {
    const ambient = (source.capabilityArguments ?? []).filter((_argument, index) => node.slotted.at(index + 1) !== true).map((argument) => argument.capability);
    return (node.slotted.at(0) !== true && this.#heads.has(source.capability)) || this.#names(ambient) || this.#names(this.#program.operationEffects(source.capability, source.tag));
  }

  #calls(node: Readonly<OptNode>, source: Readonly<Of<"call">>): boolean {
    if (source.callee.kind !== "name") { return true; }
    const ambient = source.capabilityArguments.filter((_argument, index) => node.slotted.at(index) !== true).map((argument) => argument.capability);
    return this.#names(ambient) || this.#names(this.#program.calleeEffects(source.callee.name) ?? [...this.#heads]);
  }

  // Whether the node itself may resolve one of the capabilities, so its class cannot run free of them through it.
  #own(node: Readonly<OptNode>): boolean {
    const { source } = node;
    if (source.kind === "perform") { return this.#performs(node, source); }
    if (source.kind === "call") { return this.#calls(node, source); }
    if (source.kind === "with") { return source.entries.some((entry) => entry.kind === "handlerEntry"); }
    return opaque.has(source.kind);
  }

  public free(applied: AppliedId): boolean {
    const { id } = this.#graph.findApplied(applied);
    const known = this.#memo.get(id);
    if (known !== undefined) { return known; }
    this.#memo.set(id, false);
    const free = nodesOf(this.#graph, applied).some((node) => !this.#own(node) && (node.source.kind === "function" || nodeChildren(node).every((child) => this.free(child))));
    this.#memo.set(id, free);
    return free;
  }
}

export { AmbientUse };
