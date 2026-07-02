import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import bcrypt from "bcryptjs";
import { query } from "../db.js";
import { isValidHandle, randomHandle, sanitizeHandle } from "../lib/handles.js";

interface PlayerRow {
  id: string;
  handle: string;
  password_hash: string | null;
  is_guest: boolean;
  created_at: string;
}

const PlayerPublic = Type.Object({
  id: Type.String(),
  handle: Type.String(),
  isGuest: Type.Boolean(),
});

const AuthReply = Type.Object({
  token: Type.String(),
  player: PlayerPublic,
});

const ErrorReply = Type.Object({
  error: Type.String(),
  message: Type.String(),
});

function publicPlayer(row: PlayerRow) {
  return { id: row.id, handle: row.handle, isGuest: row.is_guest };
}

const routes: FastifyPluginAsyncTypebox = async (app) => {
  /** Guest session — instant play, no password. */
  app.post(
    "/guest",
    {
      schema: {
        body: Type.Object({
          handle: Type.Optional(Type.String({ maxLength: 64 })),
        }),
        response: { 200: AuthReply },
      },
    },
    async (req) => {
      const wanted = req.body.handle ? sanitizeHandle(req.body.handle) : null;

      // try the wanted handle, then suffixed variants, then random ones
      const candidates: string[] = [];
      if (wanted) {
        candidates.push(wanted);
        for (let i = 0; i < 4; i++) {
          const suffix = String(Math.floor(Math.random() * 900) + 100);
          candidates.push(`${wanted.slice(0, 16 - 4)}_${suffix}`);
        }
      }
      for (let i = 0; i < 5; i++) candidates.push(randomHandle());

      for (const handle of candidates) {
        const { rows } = await query<PlayerRow>(
          `INSERT INTO players (handle, is_guest)
           VALUES ($1, TRUE)
           ON CONFLICT (LOWER(handle)) DO NOTHING
           RETURNING id, handle, password_hash, is_guest, created_at`,
          [handle]
        );
        const row = rows[0];
        if (row) {
          await query(
            "INSERT INTO progress (player_id) VALUES ($1) ON CONFLICT DO NOTHING",
            [row.id]
          );
          const token = app.jwt.sign({
            sub: row.id,
            handle: row.handle,
            guest: true,
          });
          return { token, player: publicPlayer(row) };
        }
      }
      throw new Error("could not allocate a unique handle");
    }
  );

  /** Register a named account (also upgrades nothing — fresh identity). */
  app.post(
    "/register",
    {
      schema: {
        body: Type.Object({
          handle: Type.String({ minLength: 3, maxLength: 16 }),
          password: Type.String({ minLength: 8, maxLength: 128 }),
        }),
        response: { 200: AuthReply, "4xx": ErrorReply },
      },
    },
    async (req, reply) => {
      const { handle, password } = req.body;
      if (!isValidHandle(handle)) {
        return reply.code(400).send({
          error: "bad_handle",
          message: "Handle must be 3–16 letters, digits or underscores.",
        } as never);
      }
      const hash = await bcrypt.hash(password, 10);
      const { rows } = await query<PlayerRow>(
        `INSERT INTO players (handle, password_hash, is_guest)
         VALUES ($1, $2, FALSE)
         ON CONFLICT (LOWER(handle)) DO NOTHING
         RETURNING id, handle, password_hash, is_guest, created_at`,
        [handle, hash]
      );
      const row = rows[0];
      if (!row) {
        return reply.code(409).send({
          error: "handle_taken",
          message: "That handle is already in use.",
        } as never);
      }
      await query(
        "INSERT INTO progress (player_id) VALUES ($1) ON CONFLICT DO NOTHING",
        [row.id]
      );
      const token = app.jwt.sign({
        sub: row.id,
        handle: row.handle,
        guest: false,
      });
      return { token, player: publicPlayer(row) };
    }
  );

  /** Login with handle + password. */
  app.post(
    "/login",
    {
      schema: {
        body: Type.Object({
          handle: Type.String({ minLength: 3, maxLength: 16 }),
          password: Type.String({ minLength: 1, maxLength: 128 }),
        }),
        response: { 200: AuthReply, "4xx": ErrorReply },
      },
    },
    async (req, reply) => {
      const { handle, password } = req.body;
      const { rows } = await query<PlayerRow>(
        `SELECT id, handle, password_hash, is_guest, created_at
         FROM players WHERE LOWER(handle) = LOWER($1)`,
        [handle]
      );
      const row = rows[0];
      const ok =
        row?.password_hash != null &&
        (await bcrypt.compare(password, row.password_hash));
      if (!row || !ok) {
        return reply.code(401).send({
          error: "bad_credentials",
          message: "Wrong handle or password.",
        } as never);
      }
      await query("UPDATE players SET last_seen_at = now() WHERE id = $1", [
        row.id,
      ]);
      const token = app.jwt.sign({
        sub: row.id,
        handle: row.handle,
        guest: false,
      });
      return { token, player: publicPlayer(row) };
    }
  );

  /**
   * Claim the CURRENT guest identity (§7 / global persistence): set a handle
   * + password on the same player row, keeping every run, XP and prestige.
   * This — not /register — is how progress is preserved across devices:
   * play instantly as a guest, claim once, log in anywhere.
   */
  app.post(
    "/claim",
    {
      preHandler: [app.authenticate],
      schema: {
        body: Type.Object({
          handle: Type.String({ minLength: 3, maxLength: 16 }),
          password: Type.String({ minLength: 8, maxLength: 128 }),
        }),
        response: { 200: AuthReply, "4xx": ErrorReply },
      },
    },
    async (req, reply) => {
      const { handle, password } = req.body;
      if (!req.user.guest) {
        return reply.code(409).send({
          error: "already_claimed",
          message: "This account already has a password — just log in.",
        } as never);
      }
      if (!isValidHandle(handle)) {
        return reply.code(400).send({
          error: "bad_handle",
          message: "Handle must be 3–16 letters, digits or underscores.",
        } as never);
      }
      const hash = await bcrypt.hash(password, 10);
      const { rows } = await query<PlayerRow>(
        `UPDATE players
         SET handle = $2, password_hash = $3, is_guest = FALSE, last_seen_at = now()
         WHERE id = $1
           AND is_guest = TRUE
           AND NOT EXISTS (
             SELECT 1 FROM players q
             WHERE LOWER(q.handle) = LOWER($2) AND q.id <> $1
           )
         RETURNING id, handle, password_hash, is_guest, created_at`,
        [req.user.sub, handle, hash]
      );
      const row = rows[0];
      if (!row) {
        return reply.code(409).send({
          error: "handle_taken",
          message: "That handle is already in use.",
        } as never);
      }
      const token = app.jwt.sign({
        sub: row.id,
        handle: row.handle,
        guest: false,
      });
      return { token, player: publicPlayer(row) };
    }
  );

  /** Who am I + progression snapshot. */
  app.get(
    "/me",
    { preHandler: [app.authenticate] },
    async (req) => {
      const { rows } = await query(
        `SELECT p.id, p.handle, p.is_guest,
                pr.highest_level, pr.total_runs, pr.total_time_ms,
                pr.structures_flattened
         FROM players p
         LEFT JOIN progress pr ON pr.player_id = p.id
         WHERE p.id = $1`,
        [req.user.sub]
      );
      const r = rows[0];
      if (!r) return { player: null };
      return {
        player: { id: r.id, handle: r.handle, isGuest: r.is_guest },
        progress: {
          highestLevel: r.highest_level ?? 1,
          totalRuns: r.total_runs ?? 0,
          totalTimeMs: Number(r.total_time_ms ?? 0),
          structuresFlattened: Number(r.structures_flattened ?? 0),
        },
      };
    }
  );
};

export default routes;
