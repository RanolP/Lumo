// Random source text over a grammar, the same from the same seed everywhere.

const modulus = 2_147_483_647;
const multiplier = 48_271;

// Park and Miller's generator.
class Random {
  #state: number;

  public constructor(seed: number) {
    this.#state = seed % modulus === 0 ? 1 : seed % modulus;
  }

  public below(bound: number): number {
    this.#state = (this.#state * multiplier) % modulus;
    return Math.floor(this.#state / modulus * bound);
  }

  public pick<Item>(items: readonly Item[]): Item {
    return items[this.below(items.length)];
  }
}

// What a name in a form may become: a leaf, or a form whose own names are drawn one level shallower.
type Grammar = Readonly<Record<string, { readonly leaves: readonly string[]; readonly forms: readonly string[] }>>;

const choices = 2;

// Replaces every $name in the form. At depth zero only leaves are drawn.
const fill = (random: Readonly<Random>, grammar: Grammar, { form, depth }: { readonly form: string; readonly depth: number }): string => form.replaceAll(/\$(?<name>\w+)/gu, (_match, name: string) => {
  const { leaves, forms } = grammar[name];
  const isLeaf = forms.length === 0 || (leaves.length > 0 && (depth <= 0 || random.below(choices) === 0));
  return fill(random, grammar, { form: random.pick(isLeaf ? leaves : forms), depth: depth - 1 });
});

export { fill, Random };
export type { Grammar };
