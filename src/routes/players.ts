import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import { query, withTransaction } from "../db.js";
import { rankFromXp, RANK_CAP } from "../lib/progression.js";

const routes: FastifyPluginAsyncTypebox = async (app) => {
  /** Public profile: progression + per-level personal bests. */
  app.get(
    "/:handle",
    {
      schema: {
        params: Type.Object({
          handle: Type.String({ minLength: 3, maxLength: 16 }),
        }),
      },
    },
    async (req, reply) => {
      const { rows } = await query(
        `SELECT p.id, p.handle, p.is_guest, p.created_at,
                pr.highest_level, pr.total_runs, pr.total_time_ms,
                pr.structures_flattened, pr.xp, pr.prestige
         FROM players p
         LEFT JOIN progress pr ON pr.player_id = p.id
         WHERE LOWER(p.handle) = LOWER($1)`,
        [req.params.handle]
      );
      const r = rows[0];
      if (!r) {
        return reply
          .code(404)
          .send({ error: "not_found", message: "No such player." } as never);
      }

      const bests = await query(
        `SELECT level, MIN(time_ms)::int AS best
         FROM runs WHERE player_id = $1
         GROUP BY level ORDER BY level`,
        [r.id]
      );

      return {
        player: {
          handle: r.handle as string,
          isGuest: r.is_guest as boolean,
          since: r.created_at,
        },
        progress: {
          highestLevel: Number(r.highest_level ?? 1),
          totalRuns: Number(r.total_runs ?? 0),
          totalTimeMs: Number(r.total_time_ms ?? 0),
          structuresFlattened: Number(r.structures_flattened ?? 0),
          xp: Number(r.xp ?? 0),
          rank: rankFromXp(Number(r.xp ?? 0)),
          prestige: Number(r.prestige ?? 0),
        },
        bests: bests.rows.map((b) => ({
          level: Number(b.level),
          timeMs: Number(b.best),
        })),
      };
    }
  );
  /**
   * §7.3 — Prestige: at the rank cap, reset XP for a permanent badge.
   */
  app.post(
    "/prestige",
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const playerId = req.user.sub;
      const out = await withTransaction(async (client) => {
        const { rows } = await client.query<{ xp: string; prestige: number }>(
          "SELECT xp, prestige FROM progress WHERE player_id = $1 FOR UPDATE",
          [playerId]
        );
        const row = rows[0];
        if (!row) return { ok: false as const, reason: "no progression yet" };
        const rank = rankFromXp(Number(row.xp));
        if (rank < RANK_CAP)
          return {
            ok: false as const,
            reason: `rank ${rank} — the cap is ${RANK_CAP}`,
          };
        const res = await client.query<{ prestige: number }>(
          `UPDATE progress SET xp = 0, prestige = prestige + 1, updated_at = now()
           WHERE player_id = $1 RETURNING prestige`,
          [playerId]
        );
        return { ok: true as const, prestige: Number(res.rows[0]?.prestige ?? 1) };
      });
      if (!out.ok) {
        return reply
          .code(409)
          .send({ error: "cannot_prestige", message: out.reason } as never);
      }
      return { prestiged: true, prestige: out.prestige, xp: 0, rank: 0 };
    }
  );
};

export default routes;
