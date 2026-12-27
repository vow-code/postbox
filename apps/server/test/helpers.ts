import type { AuthResponse } from "@postbox/shared";
import { sql } from "drizzle-orm";
import type { LlmProvider } from "../src/ai/provider.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/index.js";
import { ConsoleMailer } from "../src/mail/mailer.js";
import type { Sender } from "../src/push/push.js";
import { MemoryStore } from "../src/store/memory.js";
import { PostgresStore } from "../src/store/postgres.js";
import type { Store } from "../src/store/types.js";

/**
 * Every behaviour test runs once per store, so the in-memory store and the
 * Postgres store can't drift apart. Set TEST_DATABASE_URL to also run them
 * against a real Postgres server (CI does).
 */
export type StoreKind = "memory" | "pglite" | "postgres";
export const storeKinds: StoreKind[] = ["memory", "pglite", ...(process.env.TEST_DATABASE_URL ? ["postgres" as const] : [])];

async function makeStore(kind: StoreKind): Promise<{ store: Store; close: () => Promise<void> }> {
  if (kind === "memory") return { store: new MemoryStore(), close: async () => {} };
  const handle = await openDatabase(
    kind === "pglite" ? { pgliteDir: "memory://" } : { databaseUrl: process.env.TEST_DATABASE_URL, pgliteDir: "" },
  );
  if (kind === "postgres") {
    await handle.db.execute(sql`truncate messages, chat_members, chats, login_codes, users cascade`);
  }
  return { store: new PostgresStore(handle.db), close: handle.close };
}

export async function makeApp(
  kind: StoreKind = "memory",
  {
    presenceGraceMs = 0,
    llm,
    env = {},
    pushSender,
  }: { presenceGraceMs?: number; llm?: LlmProvider | null; env?: Record<string, string>; pushSender?: Sender } = {},
) {
  const mailer = new ConsoleMailer(() => {});
  const config = loadConfig({ NODE_ENV: "test", JWT_SECRET: "test-secret-at-least-16-chars", ...env });
  const { store, close } = await makeStore(kind);
  const { app, ctx } = await buildApp({ config, mailer, store, logger: false, presenceGraceMs, llm, pushSender });
  app.addHook("onClose", close);
  return { app, ctx, mailer };
}

type TestApp = Awaited<ReturnType<typeof makeApp>>;

/** Reads the newest code the mailer "sent" to this address. */
export function lastCode(mailer: ConsoleMailer, email: string): string {
  const mail = mailer.list().find((m) => m.to === email);
  const code = mail?.text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error(`No code mailed to ${email}`);
  return code;
}

/** The session token from a sign-in response's Set-Cookie header. */
export function sessionToken(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : [String(raw)];
  const match = cookies.map((c) => /postbox_session=([^;]+)/.exec(String(c))).find(Boolean);
  if (!match) throw new Error("No session cookie in response");
  return match[1]!;
}

export async function signIn(
  { app, mailer }: TestApp,
  email: string,
  headers: Record<string, string> = {},
): Promise<AuthResponse & { token: string }> {
  const req = await app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email } });
  if (req.statusCode !== 204) throw new Error(`request-code failed: ${req.body}`);
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/verify",
    payload: { email, code: lastCode(mailer, email) },
    headers,
  });
  if (res.statusCode !== 200) throw new Error(`verify failed: ${res.body}`);
  return { ...res.json(), token: sessionToken(res) };
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
export const cookie = (token: string) => ({ cookie: `postbox_session=${token}` });
