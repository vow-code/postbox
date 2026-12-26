import { afterEach, describe, expect, it } from "vitest";
import { bearer, lastCode, makeApp, sessionToken, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => t?.app.close());

describe.each(storeKinds)("sign in by email code (%s store)", (kind) => {
  it("emails a 6 digit code and exchanges it for a session", async () => {
    t = await makeApp(kind);
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/request-code",
      payload: { email: "  Asha@Example.com " },
    });
    expect(res.statusCode).toBe(204);
    // Emails are normalised, so "Asha@Example.com" and "asha@example.com" are one person.
    const code = lastCode(t.mailer, "asha@example.com");
    expect(code).toMatch(/^\d{6}$/);

    const verify = await t.app.inject({
      method: "POST",
      url: "/api/auth/verify",
      payload: { email: "asha@example.com", code },
    });
    expect(verify.statusCode).toBe(200);
    const { user } = verify.json();
    expect(user).toMatchObject({ email: "asha@example.com", joined: true });
    expect(verify.json().token).toBeUndefined(); // the token only travels in the httpOnly cookie
    const token = sessionToken(verify);

    const me = await t.app.inject({ method: "GET", url: "/api/me", headers: bearer(token) });
    expect(me.json()).toMatchObject({ email: "asha@example.com" });
  });

  it("rejects a wrong code, and a code can only be used once", async () => {
    t = await makeApp(kind);
    await t.app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email: "a@x.io" } });
    const code = lastCode(t.mailer, "a@x.io");
    const wrong = code === "000000" ? "111111" : "000000";

    const bad = await t.app.inject({ method: "POST", url: "/api/auth/verify", payload: { email: "a@x.io", code: wrong } });
    expect(bad.statusCode).toBe(401);

    const good = await t.app.inject({ method: "POST", url: "/api/auth/verify", payload: { email: "a@x.io", code } });
    expect(good.statusCode).toBe(200);

    const reused = await t.app.inject({ method: "POST", url: "/api/auth/verify", payload: { email: "a@x.io", code } });
    expect(reused.statusCode).toBe(401);
  });

  it("locks the code after 5 wrong guesses", async () => {
    t = await makeApp(kind);
    await t.app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email: "b@x.io" } });
    const code = lastCode(t.mailer, "b@x.io");
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      await t.app.inject({ method: "POST", url: "/api/auth/verify", payload: { email: "b@x.io", code: wrong } });
    }
    const res = await t.app.inject({ method: "POST", url: "/api/auth/verify", payload: { email: "b@x.io", code } });
    expect(res.statusCode).toBe(401);
  });

  it("rate limits code requests per email", async () => {
    t = await makeApp(kind);
    const ask = () => t.app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email: "c@x.io" } });
    for (let i = 0; i < 5; i++) expect((await ask()).statusCode).toBe(204);
    expect((await ask()).statusCode).toBe(429);
  });

  it("validates input and protects routes", async () => {
    t = await makeApp(kind);
    const bad = await t.app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email: "nope" } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/valid email/i);

    expect((await t.app.inject({ method: "GET", url: "/api/me" })).statusCode).toBe(401);
    expect((await t.app.inject({ method: "GET", url: "/api/me", headers: bearer("forged") })).statusCode).toBe(401);
  });

  it("opens a session that identifies the user", async () => {
    t = await makeApp(kind);
    const { token, user } = await signIn(t, "d@x.io");
    expect((await t.ctx.sessions.resolve(token))?.user.id).toBe(user.id);
  });
});

describe("dev outbox", () => {
  it("is off in production unless DEMO_OUTBOX is true", async () => {
    const { buildApp } = await import("../src/app.js");
    const { loadConfig } = await import("../src/config.js");
    const base = { NODE_ENV: "production", JWT_SECRET: "test-secret-at-least-16-chars", WEB_DIST: "/nonexistent" };
    const off = await buildApp({ config: loadConfig(base), logger: false });
    expect((await off.app.inject({ method: "GET", url: "/api/dev/outbox" })).statusCode).toBe(404);
    await off.app.close();
    const on = await buildApp({ config: loadConfig({ ...base, DEMO_OUTBOX: "true" }), logger: false });
    expect((await on.app.inject({ method: "GET", url: "/api/dev/outbox" })).statusCode).toBe(200);
    await on.app.close();
  });
});
