import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { ConsoleMailer } from "../src/mail/mailer.js";
import { MemoryStore } from "../src/store/memory.js";
import type { Store } from "../src/store/types.js";
import { bearer, signIn } from "./helpers.js";

/**
 * The load test showed Postgres was the limit, so the hot paths have a
 * budget of store calls (each is one database round trip in production).
 */
function counting(store: Store) {
  const calls: string[] = [];
  const proxy = new Proxy(store, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function"
        ? (...args: unknown[]) => {
            calls.push(String(prop));
            return value.apply(target, args);
          }
        : value;
    },
  });
  return { proxy, calls };
}

describe("database round trips on hot paths", () => {
  it("sends a message in three: session with user, members, insert", async () => {
    const { proxy, calls } = counting(new MemoryStore());
    const mailer = new ConsoleMailer(() => {});
    const config = loadConfig({ NODE_ENV: "test", JWT_SECRET: "test-secret-at-least-16-chars" });
    const { app, ctx } = await buildApp({ config, store: proxy, mailer, logger: false, llm: null });
    const t = { app, ctx, mailer };
    const asha = await signIn(t, "asha@x.io");
    await signIn(t, "ravi@x.io");
    const chat = (await app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })).json();

    calls.length = 0;
    const res = await app.inject({ method: "POST", url: `/api/chats/${chat.id}/messages`, headers: bearer(asha.token), payload: { body: "hi" } });
    expect(res.statusCode).toBe(201);
    // Three trips answer the send; looking for Ravi's devices to notify (he's offline) comes after.
    expect(calls.slice(0, 3)).toEqual(["findSessionWithUser", "listMembersForSend", "addMessage"]);
    expect(calls.slice(3)).toEqual(["listPushSubscriptions"]);

    calls.length = 0;
    await app.inject({ method: "POST", url: `/api/chats/${chat.id}/receipts`, headers: bearer(asha.token), payload: { readUpTo: res.json().id } });
    expect(calls).not.toContain("findChatById");
    expect(calls.filter((c) => c === "listMemberIds")).toHaveLength(1);
    await app.close();
  });
});
