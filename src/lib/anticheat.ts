/**
 * Server-side plausibility checks for submitted runs.
 * The client is never trusted: a run must look like something the game
 * could actually produce before it touches the leaderboard.
 */

export interface RunSubmission {
  level: number;
  timeMs: number;
  blocksCleared: number;
  blocksTotal: number;
}

const MIN_TIME_MS = 2_000; // absolute floor — nobody flattens a site in under 2s
const MAX_TIME_MS = 30 * 60_000; // 30 minutes — beyond this it's idle noise
const MAX_LEVEL = 200;
const MAX_BLOCKS = 2_000;
const CLEAR_RATIO = 0.9; // game rule: 90% of structures down = clear

export function validateRun(run: RunSubmission): string | null {
  if (!Number.isInteger(run.level) || run.level < 1 || run.level > MAX_LEVEL)
    return "level out of range";
  // §5 retune: bigger (deeper) sites take longer — a deep-level clear that's
  // faster than the site could physically be driven is rejected.
  const minPlausible = MIN_TIME_MS + Math.max(0, run.level - 1) * 250;
  if (!Number.isInteger(run.timeMs) || run.timeMs < minPlausible)
    return "time implausibly fast";
  if (run.timeMs > MAX_TIME_MS) return "time too long to rank";
  if (
    !Number.isInteger(run.blocksTotal) ||
    run.blocksTotal < 1 ||
    run.blocksTotal > MAX_BLOCKS
  )
    return "block count out of range";
  if (
    !Number.isInteger(run.blocksCleared) ||
    run.blocksCleared < 0 ||
    run.blocksCleared > run.blocksTotal
  )
    return "cleared count out of range";
  if (run.blocksCleared / run.blocksTotal < CLEAR_RATIO)
    return "site not actually cleared";
  return null;
}
