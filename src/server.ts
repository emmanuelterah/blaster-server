import { buildApp } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { attachRealtime } from "./realtime/index.js";

const app = await buildApp();

try {
  await app.listen({ port: config.port, host: config.host });
  // §8 — co-op realtime gateway shares the HTTP server on path /rt
  await attachRealtime(app.server);
  app.log.info("realtime gateway attached at /rt");
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    app.log.info(`${sig} received, shutting down`);
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
