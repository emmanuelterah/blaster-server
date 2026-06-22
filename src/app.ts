import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { config } from "./config.js";
import { pool } from "./db.js";
import authPlugin from "./plugins/auth.js";
import authRoutes from "./routes/auth.js";
import runRoutes from "./routes/runs.js";
import leaderboardRoutes from "./routes/leaderboard.js";
import playerRoutes from "./routes/players.js";

/** Build the Fastify app (kept separate from listen() for testability). */
export async function buildApp() {
  const app = Fastify({
    logger: {
      level: config.isProd ? "info" : "debug",
      transport: config.isProd
        ? undefined
        : { target: "pino-pretty", options: { translateTime: "HH:MM:ss" } },
    },
  }).withTypeProvider<TypeBoxTypeProvider>();

  await app.register(cors, {
    origin: config.corsOrigins,
    credentials: false,
  });
  await app.register(rateLimit, {
    max: 120,
    timeWindow: "1 minute",
  });
  await app.register(authPlugin);

  app.get("/healthz", async () => {
    let db = false;
    try {
      await pool.query("SELECT 1");
      db = true;
    } catch {
      /* db down */
    }
    return { ok: true, db, uptime: process.uptime() };
  });

  await app.register(authRoutes, { prefix: "/api/auth" });
  await app.register(runRoutes, { prefix: "/api/runs" });
  await app.register(leaderboardRoutes, { prefix: "/api/leaderboard" });
  await app.register(playerRoutes, { prefix: "/api/players" });

  return app;
}
