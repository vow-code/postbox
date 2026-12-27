import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("0.0.0.0"),
  /** Secret that protects session tokens (they're stored as an HMAC with it). Name kept for older .env files. */
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
  /** How long a device stays signed in, e.g. 30d, 12h. */
  SESSION_TTL: z.string().regex(/^\d+\s*[smhd]$/, "use a duration like 30d or 12h").default("30d"),
  /** console: print emails (and show them in the dev inbox). resend / brevo / smtp: really send them. */
  MAILER: z.enum(["console", "resend", "brevo", "smtp"]).default("console"),
  MAIL_FROM: z.string().default("Postbox <onboarding@resend.dev>"),
  RESEND_API_KEY: z.string().optional(),
  BREVO_API_KEY: z.string().optional(),
  /** e.g. smtps://user:app-password@smtp.gmail.com:465 */
  SMTP_URL: z.string().optional(),
  APP_URL: z.url().default("http://localhost:5173"),
  /** A Postgres connection string. When unset, data lives in PGLITE_DIR instead. */
  DATABASE_URL: z.string().optional(),
  /**
   * Set to run several server instances: events and presence are shared
   * through Redis. Unset, everything stays in this process.
   */
  REDIS_URL: z.string().optional(),
  /** Email digests: minutes someone must be away before one is sent. */
  DIGEST_AWAY_MINUTES: z.coerce.number().int().min(1).default(30),
  /** How often each server looks for digests to send; 0 turns digests off. */
  DIGEST_EVERY_MINUTES: z.coerce.number().int().min(0).default(5),
  /**
   * Reply by email: the domain whose mail is forwarded to /api/inbound/email
   * (e.g. reply.example.com), and the secret the forwarder sends. Both unset:
   * digests carry no reply address.
   */
  REPLY_DOMAIN: z.string().optional(),
  INBOUND_SECRET: z.string().min(16, "INBOUND_SECRET must be at least 16 characters").optional(),
  /** Sign-in codes one IP address may request per 15 minutes (browser tests raise it; keep the default in production). */
  CODE_REQUESTS_PER_IP: z.coerce.number().int().min(1).max(100_000).default(20),
  /** Optional: email a short notice here when someone reports a user. */
  REPORTS_EMAIL: z.email().optional(),
  /**
   * Photos and files. Unset: stored in Postgres (fine for a demo, 5 MB each).
   * Set S3_BUCKET and the keys for S3 or an S3-compatible store such as
   * Cloudflare R2 (with S3_ENDPOINT), 20 MB each.
   */
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_ENDPOINT: z.url().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /** Largest photo or file, in megabytes (default 5 in Postgres, 20 in S3). */
  MAX_UPLOAD_MB: z.coerce.number().min(1).max(100).optional(),
  /**
   * Web Push. Unset: keys are derived from JWT_SECRET, which is all a deploy
   * needs. Set both to use keys made with \`npx web-push generate-vapid-keys\`.
   */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  /** Contact for push services: a mailto: or https: URL. Defaults to APP_URL when it's https. */
  VAPID_SUBJECT: z.string().optional(),
  /** Bearer token for GET /metrics. Unset: /metrics is open outside production and off in production. */
  METRICS_TOKEN: z.string().min(16, "METRICS_TOKEN must be at least 16 characters").optional(),
  /** Connections each server keeps to Postgres. Mind the database's own limit across all servers. */
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(200).default(10),
  /** Folder for the built-in PGlite database used when DATABASE_URL is unset. */
  PGLITE_DIR: z.string().default("./data/pglite"),
  /**
   * Who writes "Catch me up" summaries. claude: the Claude API (needs
   * ANTHROPIC_API_KEY). fake: a canned summary for tests and offline work.
   * off: the feature is hidden. Unset picks claude when a key is set, fake
   * outside production, and off otherwise.
   */
  AI_PROVIDER: z.enum(["claude", "fake", "off"]).optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default("claude-opus-5-6"),
  /** How hard the model thinks. Summaries are easy, so low keeps them fast and cheap. */
  AI_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("low"),
  /** Most AI requests the whole server makes in a day (UTC), across all users. */
  AI_DAILY_LIMIT: z.coerce.number().int().min(0).default(500),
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

const Checked = EnvSchema.superRefine((env, ctx) => {
  if (env.MAILER === "resend" && !env.RESEND_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["RESEND_API_KEY"], message: "is required when MAILER=resend" });
  }
  if (env.MAILER === "brevo" && !env.BREVO_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["BREVO_API_KEY"], message: "is required when MAILER=brevo" });
  }
  if (env.AI_PROVIDER === "claude" && !env.ANTHROPIC_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["ANTHROPIC_API_KEY"], message: "is required when AI_PROVIDER=claude" });
  }
  if (env.REPLY_DOMAIN && !env.INBOUND_SECRET) {
    ctx.addIssue({ code: "custom", path: ["INBOUND_SECRET"], message: "is required when REPLY_DOMAIN is set" });
  }
  if (env.S3_BUCKET && (!env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY)) {
    ctx.addIssue({ code: "custom", path: ["S3_ACCESS_KEY_ID"], message: "S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required when S3_BUCKET is set" });
  }
  if (env.MAILER === "smtp" && !env.SMTP_URL) {
    ctx.addIssue({ code: "custom", path: ["SMTP_URL"], message: "is required when MAILER=smtp" });
  }
});

export type Config = z.infer<typeof EnvSchema>;

/**
 * Hosting dashboards often save a left-blank setting as an empty string, so
 * treat "" as "not set". On Render, APP_URL defaults to the service's own URL.
 */
function normalise(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) out[key] = value?.trim() === "" ? undefined : value;
  out.APP_URL ??= out.RENDER_EXTERNAL_URL;
  return out;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Checked.safeParse(normalise(env));
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return parsed.data;
}
