import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import { query } from "../db.js";
import { rankFromXp } from "../lib/progression.js";

/* Hot-read cache (global persistence §13): leaderboards are read far more
   often than they change. A short in-process TTL keeps board reads O(1)
   under load; 15s staleness is invisible to players. Swap for Redis when
   the API scales past one instance. */
const CACHE_TTL_MS = 15_000;
const cache = new Map<string, { at: number; data: unknown }>();
function cached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data as T;
  return null;
}
function store(key: string, data: unknown) {
  if (cache.size > 500) cache.clear(); // bound memory
  cache.set(key, { at: Date.now(), data });
}

const routes: FastifyPluginAsyncTypebox = async (app) => {
  /**
   * GET /?level=N     → fastest clears of a level (each player's best)
   * GET /             → career board (highest level reached, then total time)
   */
  app.get(
    "/",
    {
      schema: {
        querystring: Type.Object({
          level: Type.Optional(Type.Integer({ minimum: 1, maximum: 999 })),
          limit: Type.Optional(
            Type.Integer({ minimum: 1, maximum: 100, default: 10 })
          ),
        }),
      },
    },
    async (req) => {
      const limit = req.query.limit ?? 10;
      const key = `${req.query.level ?? "career"}:${limit}`;
      const hit = cached<object>(key);
      if (hit) return hit;

      if (req.query.level !== undefined) {
        const level = req.query.level;
        const { rows } = await query(
          `SELECT p.handle, b.best AS time_ms, b.latest
           FROM (
             SELECT player_id, MIN(time_ms) AS best, MAX(created_at) AS latest
             FROM runs WHERE level = $1
             GROUP BY player_id
           ) b
           JOIN players p ON p.id = b.player_id
           ORDER BY b.best ASC
           LIMIT $2`,
          [level, limit]
        );
        const out = {
          scope: "level",
          level,
          entries: rows.map((r, i) => ({
            rank: i + 1,
            handle: r.handle as string,
            timeMs: Number(r.time_ms),
          })),
        };
        store(key, out);
        return out;
      }

      const { rows } = await query(
        `SELECT p.handle, pr.highest_level, pr.total_runs,
                pr.total_time_ms, pr.structures_flattened, pr.xp, pr.prestige
         FROM progress pr
         JOIN players p ON p.id = pr.player_id
         WHERE pr.total_runs > 0
         ORDER BY pr.highest_level DESC, pr.total_time_ms ASC
         LIMIT $1`,
        [limit]
      );
      const out = {
        scope: "career",
        entries: rows.map((r, i) => ({
          rank: i + 1,
          handle: r.handle as string,
          highestLevel: Number(r.highest_level),
          totalRuns: Number(r.total_runs),
          totalTimeMs: Number(r.total_time_ms),
          structuresFlattened: Number(r.structures_flattened),
          xp: Number(r.xp ?? 0),
          operatorRank: rankFromXp(Number(r.xp ?? 0)),
          prestige: Number(r.prestige ?? 0),
        })),
      };
      store(key, out);
      return out;
    }
  );
};

export default routes;
