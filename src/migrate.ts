/**
 * Minimal forward-only migration runner.
 * Applies migrations/NNN_*.sql in order, tracking versions in schema_migrations.
 *
 *   npm run migrate
 */
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { pool, withTransaction } from "./db.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// works from src/ (tsx) and from dist/ (compiled)
const MIGRATIONS_DIR = path.resolve(here, "..", "migrations");

async function main() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INT PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

  const files = (await readdir(MIGRATIONS_DIR))
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();

  const { rows } = await pool.query<{ version: number }>(
    "SELECT version FROM schema_migrations"
  );
  const applied = new Set(rows.map((r) => r.version));

  for (const file of files) {
    const version = Number(file.split("_")[0]);
    if (applied.has(version)) continue;
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_migrations (version, name) VALUES ($1, $2)",
        [version, file]
      );
    });
    console.log(`applied ${file}`);
  }

  console.log("migrations up to date");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
