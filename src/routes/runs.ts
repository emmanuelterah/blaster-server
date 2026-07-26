import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import { query, withTransaction } from "../db.js";
import { validateRun } from "../lib/anticheat.js";
import {
  xpForRun,
  rankFromXp,
  xpToNextRank,
  RANK_CAP,
} from "../lib/progression.js";

const routes: FastifyPluginAsyncTypebox = async (app) => {
  /**
   * Submit a completed run. Records the run, updates progression (including
   * operator XP — DESIGN.md §7, computed server-side) and returns leaderboard
   * placement + progression state for the completion modal.
   */
  app.post(
    "/",
    {
      preHandler: [app.authenticate],
      schema: {
        body: Type.Object({
          level: Type.Integer(),
          timeMs: Type.Integer(),
          blocksCleared: Type.Integer(),
          blocksTotal: Type.Integer(),
          district: Type.Optional(Type.String({ maxLength: 24 })),
          machine: Type.Optional(Type.String({ maxLength: 24 })),
        }),
      },
    },
    async (req, reply) => {
      const playerId = req.user.sub;
      const run = req.body;

      const problem = validateRun(run);
      if (problem) {
        return reply
          .code(422)
          .send({ error: "invalid_run", message: problem } as never);
      }

      const xpGain = xpForRun(run);

      const progRow = await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO runs (player_id, level, time_ms, blocks_cleared, blocks_total,
                             district, machine)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            playerId,
            run.level,
            run.timeMs,
            run.blocksCleared,
            run.blocksTotal,
            run.district ?? null,
            run.machine ?? null,
          ]
        );
        const res = await client.query<{ xp: string; prestige: number }>(
          `INSERT INTO progress (player_id, highest_level, total_runs, total_time_ms,
                                 structures_flattened, xp, updated_at)
           VALUES ($1, $2, 1, $3, $4, $5, now())
           ON CONFLICT (player_id) DO UPDATE SET
             highest_level        = GREATEST(progress.highest_level, EXCLUDED.highest_level),
             total_runs           = progress.total_runs + 1,
             total_time_ms        = progress.total_time_ms + EXCLUDED.total_time_ms,
             structures_flattened = progress.structures_flattened + EXCLUDED.structures_flattened,
             xp                   = progress.xp + $5,
             updated_at           = now()
           RETURNING xp, prestige`,
          [playerId, run.level + 1, run.timeMs, run.blocksCleared, xpGain]
        );
        await client.query(
          "UPDATE players SET last_seen_at = now() WHERE id = $1",
          [playerId]
        );
        return res.rows[0];
      });

      const xp = Number(progRow?.xp ?? xpGain);
      const prestige = Number(progRow?.prestige ?? 0);
      const rank = rankFromXp(xp);

      // personal best on this level
      const pbRes = await query<{ best: number }>(
        `SELECT MIN(time_ms)::int AS best FROM runs
         WHERE player_id = $1 AND level = $2`,
        [playerId, run.level]
      );
      const personalBestMs = pbRes.rows[0]?.best ?? run.timeMs;
      const isPersonalBest = run.timeMs <= personalBestMs;

      // rank among each player's best time on this level
      const rankRes = await query<{ rank: number }>(
        `SELECT COUNT(*)::int + 1 AS rank FROM (
           SELECT player_id, MIN(time_ms) AS best
           FROM runs WHERE level = $1
           GROUP BY player_id
         ) b WHERE b.best < $2`,
        [run.level, personalBestMs]
      );
      const boardRank = rankRes.rows[0]?.rank ?? 1;

      // top of the board for the modal
      const topRes = await query(
        `SELECT p.handle, b.best AS time_ms
         FROM (
           SELECT player_id, MIN(time_ms) AS best
           FROM runs WHERE level = $1
           GROUP BY player_id
         ) b
         JOIN players p ON p.id = b.player_id
         ORDER BY b.best ASC
         LIMIT 5`,
        [run.level]
      );

      return {
        recorded: true,
        level: run.level,
        timeMs: run.timeMs,
        personalBestMs,
        isPersonalBest,
        rank: boardRank,
        top: topRes.rows.map((r, i) => ({
          rank: i + 1,
          handle: r.handle as string,
          timeMs: Number(r.time_ms),
        })),
        // §7 — operator progression
        progression: {
          xpGain,
          xp,
          rank,
          rankCap: RANK_CAP,
          prestige,
          xpToNext: xpToNextRank(xp),
          canPrestige: rank >= RANK_CAP,
        },
      };
    }
  );
};

export default routes;
