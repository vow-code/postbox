import type { AuthResponse } from "@postbox/shared";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { ConsoleMailer } from "../src/mail/mailer.js";

export async function makeApp() {
  const mailer = new ConsoleMailer(() => {});
  const config = loadConfig({ NODE_ENV: "test", JWT_SECRET: "test-secret-at-least-16-chars" });
  const { app, ctx } = await buildApp({ config, mailer, logger: false });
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

export async function signIn({ app, mailer }: TestApp, email: string): Promise<AuthResponse> {
  const req = await app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email } });
  if (req.statusCode !== 204) throw new Error(`request-code failed: ${req.body}`);
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/verify",
    payload: { email, code: lastCode(mailer, email) },
  });
  if (res.statusCode !== 200) throw new Error(`verify failed: ${res.body}`);
  return res.json();
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
