/**
 * Operator XP, ranks and Prestige (DESIGN.md §7).
 *
 * XP is awarded SERVER-SIDE from the validated run payload, so the client
 * cannot fabricate progression. Rank is derived from XP (never stored), and
 * Prestige resets XP for a permanent badge once the rank cap is reached.
 */

export const RANK_CAP = 20;

/** XP needed to go from rank r to rank r+1. */
export function xpForRank(r: number): number {
  return 500 + r * 350;
}

/** Total XP required to reach rank r from zero. */
export function totalXpForRank(r: number): number {
  let sum = 0;
  for (let i = 0; i < r; i++) sum += xpForRank(i);
  return sum;
}

/** Derive rank (0..RANK_CAP) from accumulated XP. */
export function rankFromXp(xp: number): number {
  let r = 0;
  let remaining = xp;
  while (r < RANK_CAP && remaining >= xpForRank(r)) {
    remaining -= xpForRank(r);
    r++;
  }
  return r;
}

/** XP still needed for the next rank (0 at the cap). */
export function xpToNextRank(xp: number): number {
  const r = rankFromXp(xp);
  if (r >= RANK_CAP) return 0;
  return totalXpForRank(r + 1) - xp;
}

/**
 * XP for a completed run. Rewards what the game wants to teach (§7.1):
 * tonnage (blocks down), depth (level), and speed (time under a level-scaled
 * reference). Kept deliberately simple and monotonic — no way to farm it
 * faster than by playing well.
 */
export function xpForRun(run: {
  level: number;
  timeMs: number;
  blocksCleared: number;
}): number {
  const tonnage = run.blocksCleared * 8;
  const depth = run.level * 40;
  const reference = (20 + run.level * 3) * 1000; // level-scaled "decent time"
  const speed = Math.max(0, Math.round(((reference - run.timeMs) / 1000) * 6));
  return tonnage + depth + speed;
}
