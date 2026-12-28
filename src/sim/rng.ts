// Small seeded random number generator (mulberry32). The state lives in TowerState.seed
// so the simulation is repeatable in tests and after loading a save.

export interface HasSeed {
  seed: number;
}

/** Returns a float in [0, 1) and advances the seed. */
export function rand(s: HasSeed): number {
  s.seed = (s.seed + 0x6d2b79f5) | 0;
  let t = s.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function pick<T>(s: HasSeed, items: readonly T[]): T {
  return items[Math.floor(rand(s) * items.length)];
}
