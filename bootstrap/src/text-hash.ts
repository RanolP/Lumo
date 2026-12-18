/* oxlint-disable no-bitwise, no-magic-numbers -- a hash mixes the bits of 32-bit words by its published constants */
// A 128-bit hash of text in plain JavaScript (cyrb128), for keys that stay in one process's memory: the compiler runs
// Where Node's crypto may not, and a runtime that keeps values for other processes hashes with SHA-256 instead.
type State = readonly [number, number, number, number];

const seeds: State = [1_779_033_703, 3_144_134_277, 1_013_904_242, 2_773_480_762];
const hexWidth = 8;
const hexRadix = 16;

const mixed = ([h1, h2, h3, h4]: State, code: number): State => {
  const m1 = h2 ^ Math.imul(h1 ^ code, 597_399_067);
  const m2 = h3 ^ Math.imul(h2 ^ code, 2_869_860_233);
  const m3 = h4 ^ Math.imul(h3 ^ code, 951_274_213);
  return [m1, m2, m3, m1 ^ Math.imul(h4 ^ code, 2_716_044_179)];
};

const finished = ([h1, h2, h3, h4]: State): State => {
  const f1 = Math.imul(h3 ^ (h1 >>> 18), 597_399_067);
  const f2 = Math.imul(h4 ^ (h2 >>> 22), 2_869_860_233);
  const f3 = Math.imul(f1 ^ (h3 >>> 17), 951_274_213);
  const f4 = Math.imul(f2 ^ (h4 >>> 19), 2_716_044_179);
  const all = f1 ^ f2 ^ f3 ^ f4;
  return [all, f2 ^ all, f3 ^ all, f4 ^ all];
};

const textHash = (text: string): string => {
  let state = seeds;
  for (let index = 0; index < text.length; index += 1) { state = mixed(state, text.codePointAt(index) ?? 0); }
  return finished(state).map((value) => (value >>> 0).toString(hexRadix).padStart(hexWidth, "0")).join("");
};

export { textHash };
