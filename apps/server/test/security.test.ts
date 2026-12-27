import { afterEach, describe, expect, it } from "vitest";
import { RateLimiter } from "../src/auth/rate-limit.js";
import { bearer, makeApp, signIn } from "./helpers.js";
import { closeSockets, connect, listen } from "./socket.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => {
  closeSockets();
  await t?.app.close();
});

describe("security headers", () => {
  it("sends them on API responses, and a CSP on pages", async () => {
    t = await makeApp();
    const api = await t.app.inject({ method: "GET", url: "/api/health" });
    expect(api.headers).toMatchObject({
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "strict-origin-when-cross-origin",
    });
    expect(api.headers["content-security-policy"]).toBeUndefined();
    const page = await t.app.inject({ method: "GET", url: "/status" });
    expect(page.headers["content-security-policy"]).toContain("script-src 'self'");
    expect(page.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  });
});

describe("rate limits", () => {
  it("caps how fast one person can send", async () => {
    t = await makeApp();
    const asha = await signIn(t, "asha@x.io");
    await signIn(t, "ravi@x.io");
    const chat = (await t.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })).json();
    let status = 201;
    let sent = 0;
    while (status === 201 && sent < 200) {
      status = (await t.app.inject({ method: "POST", url: `/api/chats/${chat.id}/messages`, headers: bearer(asha.token), payload: { body: `m${sent}` } })).statusCode;
      if (status === 201) sent++;
    }
    expect(status).toBe(429);
    expect(sent).toBe(120);
  });

  it("caps sockets per account", async () => {
    t = await makeApp();
    const port = await listen(t.app);
    const asha = await signIn(t, "asha@x.io");
    const open = Array.from({ length: 20 }, () => connect(port, asha.token));
    await Promise.all(open.map((s) => s.next("hello")));
    const extra = connect(port, asha.token);
    expect(await extra.closed()).toBe(4429);
  });

  it("forgets finished windows so memory stays bounded", () => {
    let now = 0;
    const limiter = new RateLimiter(1, 1000, () => now);
    for (let i = 0; i < 999; i++) limiter.take(`k${i}`);
    expect(limiter.size).toBe(999);
    now = 5000;
    limiter.take("trigger"); // the 1000th call sweeps
    expect(limiter.size).toBe(1);
  });
});
