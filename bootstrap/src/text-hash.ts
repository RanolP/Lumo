/* oxlint-disable no-bitwise, no-magic-numbers -- a hash mixes the bits of 32-bit words by its published constants */
// A 128-bit hash of text in plain JavaScript (cyrb128), for keys that stay in one process's memory: the compiler runs
// Where Node's crypto may not, and a runtime that keeps values for other processes hashes with SHA-256 instead.
type State = readonly [number, number, number, number];

const seeds: State = [1_779_033_703, 3_144_134_277, 1_013_904_242, 2_773_480_762];
const hexWidth = 8;
const hexRadix = 16;

// The state as fields a character changes in place: a state made anew for each character was most of the hash's time.
class Mixer {
  public h1 = seeds[0];
  public h2 = seeds[1];
  public h3 = seeds[2];
  public h4 = seeds[3];

  public mix(code: number): void {
    const m1 = this.h2 ^ Math.imul(this.h1 ^ code, 597_399_067);
    const m2 = this.h3 ^ Math.imul(this.h2 ^ code, 2_869_860_233);
    const m3 = this.h4 ^ Math.imul(this.h3 ^ code, 951_274_213);
    this.h4 = m1 ^ Math.imul(this.h4 ^ code, 2_716_044_179);
    this.h1 = m1;
    this.h2 = m2;
    this.h3 = m3;
  }
}

const finished = ([h1, h2, h3, h4]: State): State => {
  const f1 = Math.imul(h3 ^ (h1 >>> 18), 597_399_067);
  const f2 = Math.imul(h4 ^ (h2 >>> 22), 2_869_860_233);
  const f3 = Math.imul(f1 ^ (h3 >>> 17), 951_274_213);
  const f4 = Math.imul(f2 ^ (h4 >>> 19), 2_716_044_179);
  const all = f1 ^ f2 ^ f3 ^ f4;
  return [all, f2 ^ all, f3 ^ all, f4 ^ all];
};

const textHash = (text: string): string => {
  const mixer = new Mixer();
  for (let index = 0; index < text.length; index += 1) { mixer.mix(text.codePointAt(index) ?? 0); }
  return finished([mixer.h1, mixer.h2, mixer.h3, mixer.h4]).map((value) => (value >>> 0).toString(hexRadix).padStart(hexWidth, "0")).join("");
};

export { textHash };
