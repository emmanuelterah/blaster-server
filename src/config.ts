/**
 * Environment-driven configuration.
 *
 * Secrets (DATABASE_URL, JWT_SECRET) have no in-code defaults: they must come
 * from the environment — a local `.env` file in development (see
 * `.env.example`) or the real environment in Docker/production.
 */

// Load .env if present. Docker/production inject variables directly and ship
// no .env file, so a missing file is fine; already-set variables win.
try {
  process.loadEnvFile();
} catch (err) {
  if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
}

function optional(name: string, fallback: string): string {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}

function required(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === "") {
    throw new Error(
      `Missing required environment variable ${name}. Copy .env.example to .env and set it.`
    );
  }
  return v;
}

export const config = {
  port: Number(optional("PORT", "4000")),
  host: optional("HOST", "0.0.0.0"),
  databaseUrl: required("DATABASE_URL"),
  jwtSecret: required("JWT_SECRET"),
  corsOrigins: optional("CORS_ORIGIN", "http://localhost:3000")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  isProd: process.env.NODE_ENV === "production",
} as const;

if (config.isProd && config.jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters in production.");
}
