import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { buildApp } from "../src/app.js";
import { SessionService, describeDevice, parseDuration } from "../src/auth/sessions.js";
import { loadConfig } from "../src/config.js";
import { MemoryStore } from "../src/store/memory.js";
import { bearer, cookie, makeApp, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
const sockets: WebSocket[] = [];
afterEach(async () => {
  sockets.forEach((s) => s.close());
  sockets.length = 0;
  await t?.app.close();
});

const MAC_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

describe.each(storeKinds)("sessions (%s store)", (kind) => {
  it("signs in with an httpOnly, SameSite cookie that authenticates later requests", async () => {
    t = await makeApp(kind);
    await t.app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email: "a@x.io" } });
    const { lastCode } = await import("./helpers.js");
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/verify",
      payload: { email: "a@x.io", code: lastCode(t.mailer, "a@x.io") },
    });
    const set = String(res.headers["set-cookie"]);
    expect(set).toMatch(/^postbox_session=[\w-]{40,};/);
    expect(set).toMatch(/HttpOnly/);
    expect(set).toMatch(/SameSite=Lax/);
    expect(set).toMatch(/Path=\//);
    expect(set).toMatch(/Max-Age=2592000/); // 30 days
    expect(set).not.toMatch(/Secure/); // plain http in development

    const token = /postbox_session=([^;]+)/.exec(set)![1]!;
    const me = await t.app.inject({ method: "GET", url: "/api/me", headers: cookie(token) });
    expect(me.json()).toMatchObject({ email: "a@x.io" });
  });

  it("rejects cookie-authenticated requests coming from another website", async () => {
    t = await makeApp(kind);
    const { token } = await signIn(t, "a@x.io");
    const evil = await t.app.inject({
      method: "PATCH",
      url: "/api/me",
      headers: { ...cookie(token), origin: "https://evil.example", host: "localhost:3000" },
      payload: { displayName: "pwned" },
    });
    expect(evil.statusCode).toBe(401);
    const ok = await t.app.inject({
      method: "PATCH",
      url: "/api/me",
      headers: { ...cookie(token), origin: "http://localhost:5173", host: "localhost:3000" },
      payload: { displayName: "Asha" },
    });
    expect(ok.statusCode).toBe(200);
  });

  it("signs out one device without touching the others", async () => {
    t = await makeApp(kind);
    const laptop = await signIn(t, "a@x.io", { "user-agent": MAC_CHROME });
    const phone = await signIn(t, "a@x.io", { "user-agent": IPHONE_SAFARI });

    const devices = (await t.app.inject({ method: "GET", url: "/api/me/sessions", headers: cookie(laptop.token) })).json();
    expect(devices.map((d: { device: string }) => d.device).sort()).toEqual(["Chrome on macOS", "Safari on iOS"]);
    expect(devices.find((d: { current: boolean }) => d.current).device).toBe("Chrome on macOS");

    const out = await t.app.inject({ method: "POST", url: "/api/auth/sign-out", headers: cookie(laptop.token) });
    expect(out.statusCode).toBe(204);
    expect(String(out.headers["set-cookie"])).toMatch(/postbox_session=;.*Expires=Thu, 01 Jan 1970/);
    expect((await t.app.inject({ method: "GET", url: "/api/me", headers: cookie(laptop.token) })).statusCode).toBe(401);
    expect((await t.app.inject({ method: "GET", url: "/api/me", headers: cookie(phone.token) })).statusCode).toBe(200);
  });

  it("signs out everywhere and closes open sockets at once", async () => {
    t = await makeApp(kind);
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (t.app.server.address() as AddressInfo).port;
    const laptop = await signIn(t, "a@x.io");
    const phone = await signIn(t, "a@x.io");

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: cookie(phone.token) });
    sockets.push(ws);
    await new Promise((r) => ws.once("message", r)); // hello
    const closed = new Promise<number>((r) => ws.once("close", (code) => r(code)));

    const out = await t.app.inject({ method: "POST", url: "/api/auth/sign-out-everywhere", headers: bearer(laptop.token) });
    expect(out.statusCode).toBe(204);
    expect(await closed).toBe(4401);
    for (const token of [laptop.token, phone.token]) {
      expect((await t.app.inject({ method: "GET", url: "/api/me", headers: cookie(token) })).statusCode).toBe(401);
    }
  });

  it("lets you change your name, and people you chat with see it live", async () => {
    t = await makeApp(kind);
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (t.app.server.address() as AddressInfo).port;
    const asha = await signIn(t, "asha@x.io");
    const ravi = await signIn(t, "ravi@x.io");
    const stranger = await signIn(t, "eve@x.io");
    await t.app.inject({ method: "POST", url: "/api/chats", headers: cookie(asha.token), payload: { emails: ["ravi@x.io"] } });

    const listen = (token: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: cookie(token) });
      sockets.push(ws);
      const events: Array<{ type: string; user?: { displayName: string } }> = [];
      ws.on("message", (d) => events.push(JSON.parse(String(d))));
      return { events, ready: new Promise((r) => ws.once("message", r)) };
    };
    const raviWs = listen(ravi.token);
    const eveWs = listen(stranger.token);
    await Promise.all([raviWs.ready, eveWs.ready]);

    const bad = await t.app.inject({ method: "PATCH", url: "/api/me", headers: cookie(asha.token), payload: { displayName: "  " } });
    expect(bad.statusCode).toBe(400);
    const res = await t.app.inject({
      method: "PATCH",
      url: "/api/me",
      headers: cookie(asha.token),
      payload: { displayName: "Asha Rao" },
    });
    expect(res.json()).toMatchObject({ displayName: "Asha Rao" });

    await new Promise((r) => setTimeout(r, 100));
    expect(raviWs.events.find((e) => e.type === "user.updated")?.user?.displayName).toBe("Asha Rao");
    expect(eveWs.events.some((e) => e.type === "user.updated")).toBe(false);

    const chats = (await t.app.inject({ method: "GET", url: "/api/chats", headers: cookie(ravi.token) })).json();
    expect(chats[0].title).toBe("Asha Rao");
  });
});

describe("session building blocks", () => {
  it("rejects expired sessions and removes them", async () => {
    let now = new Date("2026-01-01T00:00:00Z");
    const store = new MemoryStore();
    const user = await store.upsertUserByEmail("a@x.io");
    const sessions = new SessionService(store, "secret-at-least-16-chars", "1h", () => now);
    const { token } = await sessions.create(user.id, null);
    expect(await sessions.resolve(token)).not.toBeNull();
    now = new Date("2026-01-01T01:00:01Z");
    expect(await sessions.resolve(token)).toBeNull();
    expect(await store.listSessionsForUser(user.id)).toHaveLength(0);
  });

  it("stores only an HMAC of the token", async () => {
    const store = new MemoryStore();
    const user = await store.upsertUserByEmail("a@x.io");
    const { token, session } = await new SessionService(store, "secret-at-least-16-chars", "1d").create(user.id);
    expect(session.tokenHash).not.toContain(token);
    expect(await new SessionService(store, "a-different-secret-value", "1d").resolve(token)).toBeNull();
  });

  it("parses durations and names devices", () => {
    expect(parseDuration("30d")).toBe(30 * 86_400_000);
    expect(parseDuration("12h")).toBe(12 * 3_600_000);
    expect(() => parseDuration("soon")).toThrow();
    expect(describeDevice(MAC_CHROME)).toBe("Chrome on macOS");
    expect(describeDevice(IPHONE_SAFARI)).toBe("Safari on iOS");
    expect(describeDevice(null)).toBe("Unknown device");
  });

  it("marks the cookie Secure in production", async () => {
    const config = loadConfig({ NODE_ENV: "production", JWT_SECRET: "test-secret-at-least-16-chars", DEMO_OUTBOX: "true", WEB_DIST: "/nonexistent" });
    const { app } = await buildApp({ config, logger: false });
    await app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email: "a@x.io" } });
    const outbox = (await app.inject({ method: "GET", url: "/api/dev/outbox" })).json();
    const code = outbox[0].text.match(/\d{6}/)[0];
    const res = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { email: "a@x.io", code } });
    expect(String(res.headers["set-cookie"])).toMatch(/Secure/);
    await app.close();
  });
});
