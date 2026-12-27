import { afterEach, describe, expect, it } from "vitest";
import { cookie, makeApp, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => t?.app.close());

describe.each(storeKinds)("offline catch-up and unread counts (%s store)", (kind) => {
  async function setup() {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha@x.io");
    const ravi = await signIn(t, "ravi@x.io");
    const eve = await signIn(t, "eve@x.io");
    const newChat = async (token: string, emails: string[], name?: string) =>
      (await t.app.inject({ method: "POST", url: "/api/chats", headers: cookie(token), payload: { emails, name } })).json();
    const send = async (token: string, chatId: string, body: string) =>
      (
        await t.app.inject({
          method: "POST",
          url: `/api/chats/${chatId}/messages`,
          headers: cookie(token),
          payload: { body },
        })
      ).json();
    const sync = async (token: string, query = "") =>
      (await t.app.inject({ method: "GET", url: `/api/sync${query}`, headers: cookie(token) })).json();
    return { asha, ravi, eve, newChat, send, sync };
  }

  it("returns everything after the last message the device saw, across chats, in order", async () => {
    const { asha, ravi, eve, newChat, send, sync } = await setup();
    const direct = await newChat(asha.token, ["ravi@x.io"]);
    const group = await newChat(eve.token, ["ravi@x.io", "asha@x.io"], "Trip");
    const other = await newChat(eve.token, ["asha@x.io"]); // ravi isn't in this one

    const seen = await send(asha.token, direct.id, "before going offline");
    // Ravi goes offline; three things happen.
    const m1 = await send(asha.token, direct.id, "you there?");
    await send(eve.token, other.id, "not for ravi");
    const m2 = await send(eve.token, group.id, "tickets booked");
    const m3 = await send(asha.token, direct.id, "call me");

    const result = await sync(ravi.token, `?since=${seen.id}`);
    expect(result.messages.map((m: { id: string }) => m.id)).toEqual([m1.id, m2.id, m3.id]);
    expect(result.hasMore).toBe(false);
  });

  it("pages through a long backlog", async () => {
    const { asha, ravi, newChat, send, sync } = await setup();
    const chat = await newChat(asha.token, ["ravi@x.io"]);
    const first = await send(asha.token, chat.id, "start");
    for (let i = 0; i < 5; i++) await send(asha.token, chat.id, `m${i}`);

    const page1 = await sync(ravi.token, `?since=${first.id}&limit=3`);
    expect(page1.messages.map((m: { body: string }) => m.body)).toEqual(["m0", "m1", "m2"]);
    expect(page1.hasMore).toBe(true);
    const page2 = await sync(ravi.token, `?since=${page1.messages.at(-1).id}&limit=3`);
    expect(page2.messages.map((m: { body: string }) => m.body)).toEqual(["m3", "m4"]);
    expect(page2.hasMore).toBe(false);

    const latest = await sync(ravi.token, "?limit=2");
    expect(latest.messages.map((m: { body: string }) => m.body)).toEqual(["m3", "m4"]);
  });

  it("counts unread messages from others until you read them", async () => {
    const { asha, ravi, newChat, send } = await setup();
    const chat = await newChat(asha.token, ["ravi@x.io"]);
    await send(asha.token, chat.id, "one");
    const two = await send(asha.token, chat.id, "two");
    await send(ravi.token, chat.id, "my own message doesn't count");

    const unread = async (token: string) =>
      (await t.app.inject({ method: "GET", url: "/api/chats", headers: cookie(token) })).json()[0].unreadCount;
    expect(await unread(ravi.token)).toBe(2);
    expect(await unread(asha.token)).toBe(1);

    await t.app.inject({
      method: "POST",
      url: `/api/chats/${chat.id}/receipts`,
      headers: cookie(ravi.token),
      payload: { readUpTo: two.id },
    });
    expect(await unread(ravi.token)).toBe(0);
  });
});
