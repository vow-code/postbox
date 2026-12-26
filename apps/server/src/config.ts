import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("0.0.0.0"),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
  SESSION_TTL: z.string().default("7d"),
  MAILER: z.enum(["console"]).default("console"),
  MAIL_FROM: z.string().default("Postbox <no-reply@example.com>"),
  APP_URL: z.url().default("http://localhost:5173"),
  /** A Postgres connection string. When unset, data lives in PGLITE_DIR instead. */
  DATABASE_URL: z.string().optional(),
  /** Folder for the built-in PGlite database used when DATABASE_URL is unset. */
  PGLITE_DIR: z.string().default("./data/pglite"),
  /** Folder with the built web app; served by the API when it exists. */
  WEB_DIST: z.string().optional(),
  /**
   * Shows "sent" emails at /api/dev/outbox. On by default outside production.
   * Set to "true" for a public demo before a real mail provider is set up.
   */
  DEMO_OUTBOX: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return parsed.data;
}
