import { afterEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { ConsoleMailer } from "../src/mail/mailer.js";
import { MemoryStore } from "../src/store/memory.js";
import { bearer, signIn } from "./helpers.js";
import { closeSockets, connect, listen } from "./socket.js";

/**
 * Two server instances sharing one database and one Redis, the way they run
 * behind a load balancer. Set TEST_REDIS_URL to run these (CI does).
 */
const REDIS = process.env.TEST_REDIS_URL;

let apps: Array<Awaited<ReturnType<typeof buildApp>>["app"]> = [];
afterEach(async () => {
  closeSockets();
  await Promise.all(apps.map((a) => a.close()));
  apps = [];
});

async function cluster() {
  const store = new MemoryStore(); // stands in for the shared Postgres
  const config = loadConfig({ NODE_ENV: "test", JWT_SECRET: "test-secret-at-least-16-chars" });
  const make = async () => {
    // Each server has its own mailer, as in production; demo-mode codes are shared through Redis.
    const mailer = new ConsoleMailer(() => {});
    const { app, ctx } = await buildApp({ config, store, mailer, logger: false, presenceGraceMs: 0, llm: null, redisUrl: REDIS });
    apps.push(app);
    return { app, ctx, mailer, port: await listen(app) };
  };
  return [await make(), await make()] as const;
}

describe.runIf(REDIS)("several server instances over Redis", () => {
  it("delivers a message sent through one server to a socket on the other", async () => {
    const [one, two] = await cluster();
    const asha = await signIn(one, "asha@x.io");
    const ravi = await signIn(one, "ravi@x.io");
    const raviOnTwo = connect(two.port, ravi.token);
    await raviOnTwo.next("hello");

    const chat = (
      await one.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })
    ).json();
    expect((await raviOnTwo.next("chat.created")).chat.id).toBe(chat.id);
    await one.app.inject({ method: "POST", url: `/api/chats/${chat.id}/messages`, headers: bearer(asha.token), payload: { body: "across servers" } });
    expect((await raviOnTwo.next("message.created")).message.body).toBe("across servers");
  });

  it("counts presence across servers", async () => {
    const [one, two] = await cluster();
    const asha = await signIn(one, "asha@x.io");
    const ravi = await signIn(one, "ravi@x.io");
    await one.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } });
    const ashaOnOne = connect(one.port, asha.token);
    await ashaOnOne.next("hello");

    const phone = connect(two.port, ravi.token); // Ravi's phone on server two
    await phone.next("hello");
    expect((await ashaOnOne.next("presence.updated")).presence.online).toBe(true);
    const laptop = connect(one.port, ravi.token); // and his laptop on server one
    await laptop.next("hello");
    expect(await ashaOnOne.none("presence.updated")).toBe(true); // still the same "online"

    // Server one asks Redis, so it knows Ravi is online even with only the phone left on two.
    laptop.ws.close();
    expect(await ashaOnOne.none("presence.updated")).toBe(true);
    const listed = (await one.app.inject({ method: "GET", url: "/api/presence", headers: bearer(asha.token) })).json();
    expect(listed[0].online).toBe(true);

    phone.ws.close();
    expect((await ashaOnOne.next("presence.updated")).presence.online).toBe(false);
  });

  it("signs a person out on every server", async () => {
    const [one, two] = await cluster();
    const ravi = await signIn(one, "ravi@x.io");
    const onTwo = connect(two.port, ravi.token);
    await onTwo.next("hello");
    const closed = onTwo.closed();
    await one.app.inject({ method: "POST", url: "/api/auth/sign-out-everywhere", headers: bearer(ravi.token) });
    expect(await closed).toBe(4401);
  });

  it("shares the demo outbox, so a code asked for on one server shows on the other", async () => {
    const [one, two] = await cluster();
    await one.app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email: "asha@x.io" } });
    await new Promise((r) => setTimeout(r, 100));
    const onTwo = (await two.app.inject({ method: "GET", url: "/api/dev/outbox" })).json();
    expect(onTwo.map((e: { to: string }) => e.to)).toContain("asha@x.io");
  });

  it("ignores the counts of a server that died without cleaning up", async () => {
    const redis = new Redis(REDIS!);
    const [one] = await cluster();
    const asha = await signIn(one, "asha@x.io");
    const ravi = await signIn(one, "ravi@x.io");
    await one.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } });
    // A crashed server left "Ravi has 2 connections here", and its heartbeat has expired.
    await redis.hset(`pb:conn:${ravi.user.id}`, "crashed-instance", "2");
    const listed = (await one.app.inject({ method: "GET", url: "/api/presence", headers: bearer(asha.token) })).json();
    expect(listed[0].online).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(await redis.hexists(`pb:conn:${ravi.user.id}`, "crashed-instance")).toBe(0); // cleaned up
    await redis.quit();
  });
});
