import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/index.js";
import { PostgresStore } from "./store/postgres.js";

const config = loadConfig();
const database = await openDatabase({
  databaseUrl: config.DATABASE_URL || undefined,
  pgliteDir: config.PGLITE_DIR,
  poolSize: config.DB_POOL_SIZE,
  log: (msg) => console.warn(msg),
});
const { app, ctx } = await buildApp({ config, store: new PostgresStore(database.db) });
app.log.info(`database: ${database.kind}`);
if (config.DIGEST_EVERY_MINUTES > 0) ctx.digest.start(config.DIGEST_EVERY_MINUTES * 60_000);
app.log.info(`realtime: ${config.REDIS_URL ? "shared through Redis (several instances)" : "this process only"}`);
app.log.info(
  `catch me up: ${ctx.catchUp ? (config.AI_PROVIDER === "fake" || !config.ANTHROPIC_API_KEY ? "fake summaries (no AI key set)" : `Claude (${config.AI_MODEL})`) : "off"}`,
);
app.log.info(`email: ${config.MAILER}${config.MAILER === "console" ? " (printed here, not sent)" : ""}`);
if (config.NODE_ENV === "production" && config.MAILER === "console") {
  app.log.warn(
    config.DEMO_OUTBOX
      ? "DEMO MODE: sign-in codes are shown on the sign-in page to anyone. Fine for a demo, not for real users. Set MAILER to send real email."
      : "No email provider is set (MAILER=console) and DEMO_OUTBOX is off, so nobody can receive a sign-in code. Set MAILER or DEMO_OUTBOX=true.",
  );
}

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
