import { afterEach, describe, expect, it } from "vitest";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";
import { closeSockets, connect, listen } from "./socket.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => {
  closeSockets();
  await t?.app.close();
});

async function setUp(kind: (typeof storeKinds)[number]) {
  t = await makeApp(kind);
  const asha = await signIn(t, "asha@x.io");
  const ravi = await signIn(t, "ravi@x.io");
  const req = (token: string, method: string, url: string, payload?: object) =>
    t.app.inject({ method: method as "GET", url, headers: bearer(token), payload });
  const chat = (await req(asha.token, "POST", "/api/chats", { emails: ["ravi@x.io"] })).json();
  const say = async (token: string, body: string, replyToId?: string) =>
    (await req(token, "POST", `/api/chats/${chat.id}/messages`, { body, replyToId })).json();
  const history = async () => (await req(asha.token, "GET", `/api/chats/${chat.id}/messages`)).json();
  return { asha, ravi, req, chat, say, history };
}

describe.each(storeKinds)("quoted replies (%s store)", (kind) => {
  it("sends a reply with the quoted message, live and in history", async () => {
    const { asha, ravi, say, history } = await setUp(kind);
    const port = await listen(t.app);
    const tab = connect(port, asha.token);
    await tab.next("hello");
    const question = await say(asha.token, "Dinner Friday at 8?");
    await tab.next("message.created");
    const answer = await say(ravi.token, "Yes!", question.id);
    expect(answer.replyTo).toEqual({ id: question.id, senderId: asha.user.id, body: "Dinner Friday at 8?", deleted: false });
    expect((await tab.next("message.created")).message.replyTo?.id).toBe(question.id);
    expect((await history()).at(-1).replyTo.body).toBe("Dinner Friday at 8?");
  });

  it("refuses to quote a message from another chat", async () => {
    const { asha, req, say } = await setUp(kind);
    await signIn(t, "zoe@x.io");
    const other = (await req(asha.token, "POST", "/api/chats", { emails: ["zoe@x.io"] })).json();
    const elsewhere = (await req(asha.token, "POST", `/api/chats/${other.id}/messages`, { body: "secret" })).json();
    const res = await req(asha.token, "POST", `/api/chats/${(await say(asha.token, "x")).chatId}/messages`, {
      body: "leak",
      replyToId: elsewhere.id,
    });
    expect(res.statusCode).toBe(400);
  });
});

describe.each(storeKinds)("reactions (%s store)", (kind) => {
  it("sets, replaces and removes one reaction per person, live", async () => {
    const { asha, ravi, req, chat, say, history } = await setUp(kind);
    const port = await listen(t.app);
    const tab = connect(port, asha.token);
    await tab.next("hello");
    const m = await say(asha.token, "Booked the table");
    await tab.next("message.created");
    const url = `/api/chats/${chat.id}/messages/${m.id}/reaction`;

    expect((await req(ravi.token, "PUT", url, { emoji: "👍" })).json()).toEqual([{ emoji: "👍", userIds: [ravi.user.id] }]);
    expect((await tab.next("reactions.updated")).reactions).toEqual([{ emoji: "👍", userIds: [ravi.user.id] }]);
    await req(asha.token, "PUT", url, { emoji: "👍" });
    await req(ravi.token, "PUT", url, { emoji: "❤️" }); // replaces Ravi's 👍
    const reactions = (await history()).at(-1).reactions;
    expect(reactions).toEqual(
      expect.arrayContaining([
        { emoji: "👍", userIds: [asha.user.id] },
        { emoji: "❤️", userIds: [ravi.user.id] },
      ]),
    );
    expect((await req(ravi.token, "DELETE", url)).json()).toEqual([{ emoji: "👍", userIds: [asha.user.id] }]);
  });

  it("accepts one emoji only, and only from members", async () => {
    const { asha, req, chat, say } = await setUp(kind);
    const m = await say(asha.token, "hi");
    const url = `/api/chats/${chat.id}/messages/${m.id}/reaction`;
    expect((await req(asha.token, "PUT", url, { emoji: "lol" })).statusCode).toBe(400);
    expect((await req(asha.token, "PUT", url, { emoji: "👍👍" })).statusCode).toBe(400);
    expect((await req(asha.token, "PUT", url, { emoji: "👍🏽" })).statusCode).toBe(200);
    const zoe = await signIn(t, "zoe@x.io");
    expect((await req(zoe.token, "PUT", url, { emoji: "👍" })).statusCode).toBe(404);
  });
});
