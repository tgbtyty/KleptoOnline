/**
 * Deterministic seeded RNG (mulberry32). The RNG state lives inside GameState
 * so that the host is authoritative and every roll/shuffle is reproducible
 * (useful for replays, tests and debugging balance issues).
 */
export function nextRandom(seed: number): [value: number, nextSeed: number] {
  const t = (seed + 0x6d2b79f5) | 0;
  let r = Math.imul(t ^ (t >>> 15), 1 | t);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  const value = ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  return [value, t];
}

/** Small mutable wrapper used inside a single reducer step. */
export class Rng {
  constructor(public seed: number) {}
  next(): number {
    const [v, s] = nextRandom(this.seed);
    this.seed = s;
    return v;
  }
  /** integer in [1, sides] */
  die(sides = 6): number {
    return 1 + Math.floor(this.next() * sides);
  }
  shuffle<T>(arr: T[]): T[] {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
}

export function randomSeed(): number {
  return (Math.random() * 2 ** 31) | 0;
}
