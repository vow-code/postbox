import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { ConsoleMailer } from "../src/mail/mailer.js";
import { isDatabaseUnavailable } from "../src/observability/errors.js";
import { MemoryStore } from "../src/store/memory.js";
import type { Store } from "../src/store/types.js";
import { bearer, makeApp, signIn } from "./helpers.js";

let apps: Array<{ close: () => Promise<unknown> }> = [];
afterEach(async () => {
  await Promise.all(apps.map((a) => a.close()));
  apps = [];
});

/** An app whose store fails in a chosen way, to see how errors reach clients. */
async function appWith(store: Store, env: Record<string, string> = {}) {
  const config = loadConfig({ NODE_ENV: "test", JWT_SECRET: "test-secret-at-least-16-chars", ...env });
  const mailer = new ConsoleMailer(() => {});
  const { app, ctx } = await buildApp({ config, store, mailer, logger: false, llm: null });
  apps.push(app);
  return { app, ctx, mailer };
}

function failing(method: keyof Store, error: unknown): Store {
  const store = new MemoryStore();
  return new Proxy(store, {
    get(target, prop, receiver) {
      if (prop === method) return async () => Promise.reject(error);
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe("request ids", () => {
  it("returns one on every response, reusing a caller's", async () => {
    const t = await makeApp();
    apps.push(t.app);
    const fresh = await t.app.inject({ method: "GET", url: "/api/health" });
    expect(fresh.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    const passed = await t.app.inject({ method: "GET", url: "/api/health", headers: { "x-request-id": "lb-req-12345678" } });
    expect(passed.headers["x-request-id"]).toBe("lb-req-12345678");
    const junk = await t.app.inject({ method: "GET", url: "/api/health", headers: { "x-request-id": "<script>" } });
    expect(junk.headers["x-request-id"]).not.toBe("<script>");
  });

  it("puts the id in a 500, and answers 503 when the database is unreachable", async () => {
    const bug = await appWith(failing("listChatsForUser", new Error("bug in a query")));
    const user = await signIn(bug, "asha@x.io");
    const res = await bug.app.inject({ method: "GET", url: "/api/chats", headers: bearer(user.token) });
    expect(res.statusCode).toBe(500);
    expect(res.json().requestId).toBe(res.headers["x-request-id"]);
    expect(res.json().error).not.toContain("bug in a query"); // no internals leak

    const down = await appWith(failing("listChatsForUser", Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })));
    const ravi = await signIn(down, "ravi@x.io");
    const res2 = await down.app.inject({ method: "GET", url: "/api/chats", headers: bearer(ravi.token) });
    expect(res2.statusCode).toBe(503);
    expect(res2.headers["retry-after"]).toBe("5");
  });

  it("recognises database outages by code and message", () => {
    expect(isDatabaseUnavailable({ code: "57P01" })).toBe(true);
    expect(isDatabaseUnavailable({ code: "08006" })).toBe(true);
    expect(isDatabaseUnavailable(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(isDatabaseUnavailable({ code: "23505" })).toBe(false); // unique violation is a real error
  });
});

describe("readiness and status", () => {
  it("reports the database", async () => {
    const ok = await appWith(new MemoryStore());
    expect((await ok.app.inject({ method: "GET", url: "/api/ready" })).statusCode).toBe(200);
    const status = (await ok.app.inject({ method: "GET", url: "/api/status" })).json();
    expect(status).toMatchObject({ ok: true, components: { database: { ok: true }, email: { mode: "console" } } });
    const page = await ok.app.inject({ method: "GET", url: "/status" });
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.body).toContain("All systems working");

    const down = await appWith(failing("ping", new Error("down")));
    expect((await down.app.inject({ method: "GET", url: "/api/ready" })).statusCode).toBe(503);
    expect((await down.app.inject({ method: "GET", url: "/status" })).body).toContain("Something is wrong");
  });
});

describe("metrics", () => {
  it("counts requests and messages", async () => {
    const t = await makeApp();
    apps.push(t.app);
    const asha = await signIn(t, "asha@x.io");
    await signIn(t, "ravi@x.io");
    const chat = (await t.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })).json();
    await t.app.inject({ method: "POST", url: `/api/chats/${chat.id}/messages`, headers: bearer(asha.token), payload: { body: "hi" } });
    const text = (await t.app.inject({ method: "GET", url: "/metrics" })).body;
    expect(text).toContain("postbox_messages_sent_total 1");
    expect(text).toMatch(/postbox_http_requests_total\{method="POST",route="\/api\/chats\/:id\/messages",status="201"\} 1/);
    expect(text).toContain("postbox_process_cpu_seconds_total");
  });

  it("needs the token when one is set, and is off in production without one", async () => {
    const guarded = await appWith(new MemoryStore(), { METRICS_TOKEN: "metrics-token-0123456789" });
    expect((await guarded.app.inject({ method: "GET", url: "/metrics" })).statusCode).toBe(401);
    expect((await guarded.app.inject({ method: "GET", url: "/metrics", headers: { authorization: "Bearer metrics-token-0123456789" } })).statusCode).toBe(200);
    const prod = await appWith(new MemoryStore(), { NODE_ENV: "production", APP_URL: "https://postbox.test" });
    expect((await prod.app.inject({ method: "GET", url: "/metrics" })).statusCode).toBe(404);
  });
});
