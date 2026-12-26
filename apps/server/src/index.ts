import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/index.js";
import { PostgresStore } from "./store/postgres.js";

const config = loadConfig();
const database = await openDatabase({ databaseUrl: config.DATABASE_URL || undefined, pgliteDir: config.PGLITE_DIR });
const { app } = await buildApp({ config, store: new PostgresStore(database.db) });
app.log.info(`database: ${database.kind}`);
app.log.info(`email: ${config.MAILER}${config.MAILER === "console" ? " (printed here and shown in the dev inbox, not sent)" : ""}`);

try {
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await app.close();
    await database.close();
    process.exit(0);
  });
}
