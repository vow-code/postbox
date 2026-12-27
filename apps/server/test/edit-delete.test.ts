import { afterEach, describe, expect, it, vi } from "vitest";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";
import { closeSockets, connect, listen } from "./socket.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => {
  vi.useRealTimers();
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
  const history = async (token = asha.token) => (await req(token, "GET", `/api/chats/${chat.id}/messages`)).json();
  const msgUrl = (id: string) => `/api/chats/${chat.id}/messages/${id}`;
  return { asha, ravi, req, chat, say, history, msgUrl };
}

describe.each(storeKinds)("edit and delete for everyone (%s store)", (kind) => {
  it("edits your own message, live and in history", async () => {
    const { asha, ravi, req, say, history, msgUrl } = await setUp(kind);
    const port = await listen(t.app);
    const tab = connect(port, ravi.token);
    await tab.next("hello");
    const m = await say(asha.token, "Dinner at 7");
    await tab.next("message.created");
    const edited = (await req(asha.token, "PATCH", msgUrl(m.id), { body: "Dinner at 8" })).json();
    expect(edited.body).toBe("Dinner at 8");
    expect(edited.editedAt).toBeTruthy();
    const live = await tab.next("message.updated");
    expect(live.message).toMatchObject({ id: m.id, body: "Dinner at 8" });
    expect((await history(ravi.token)).at(-1)).toMatchObject({ id: m.id, body: "Dinner at 8", deleted: false });
  });

  it("deletes for everyone: body, reactions and quotes are cleared", async () => {
    const { asha, ravi, req, chat, say, history, msgUrl } = await setUp(kind);
    const m = await say(asha.token, "Oops, wrong chat");
    await req(ravi.token, "PUT", `${msgUrl(m.id)}/reaction`, { emoji: "😂" });
    const reply = await say(ravi.token, "ha", m.id);
    const port = await listen(t.app);
    const tab = connect(port, ravi.token);
    await tab.next("hello");
    const res = await req(asha.token, "DELETE", msgUrl(m.id));
    expect(res.json()).toMatchObject({ id: m.id, body: "", deleted: true, reactions: [] });
    expect((await tab.next("message.updated")).message).toMatchObject({ id: m.id, deleted: true, body: "" });
    const list = await history(ravi.token);
    expect(list.find((x: { id: string }) => x.id === reply.id).replyTo).toMatchObject({ id: m.id, body: "", deleted: true });
    // Gone means gone: no editing it, reacting to it or quoting it.
    expect((await req(asha.token, "PATCH", msgUrl(m.id), { body: "back" })).statusCode).toBe(409);
    expect((await req(ravi.token, "PUT", `${msgUrl(m.id)}/reaction`, { emoji: "👍" })).statusCode).toBe(404);
    expect((await req(ravi.token, "POST", `/api/chats/${chat.id}/messages`, { body: "x", replyToId: m.id })).statusCode).toBe(400);
    // Deleting it again says so rather than pretending.
    expect((await req(asha.token, "DELETE", msgUrl(m.id))).statusCode).toBe(409);
  });

  it("only the sender can change a message", async () => {
    const { asha, ravi, req, say, msgUrl } = await setUp(kind);
    const m = await say(asha.token, "mine");
    expect((await req(ravi.token, "PATCH", msgUrl(m.id), { body: "hijack" })).statusCode).toBe(403);
    expect((await req(ravi.token, "DELETE", msgUrl(m.id))).statusCode).toBe(403);
    const zoe = await signIn(t, "zoe@x.io");
    expect((await req(zoe.token, "DELETE", msgUrl(m.id))).statusCode).toBe(404);
  });

  it("edits only within 15 minutes and deletes only within an hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-27T10:00:00Z"));
    const { asha, req, say, msgUrl } = await setUp(kind);
    const m = await say(asha.token, "on time");
    vi.setSystemTime(new Date("2026-12-27T10:14:00Z"));
    expect((await req(asha.token, "PATCH", msgUrl(m.id), { body: "still fine" })).statusCode).toBe(200);
    vi.setSystemTime(new Date("2026-12-27T10:16:00Z"));
    expect((await req(asha.token, "PATCH", msgUrl(m.id), { body: "too late" })).statusCode).toBe(403);
    vi.setSystemTime(new Date("2026-12-27T11:01:00Z"));
    expect((await req(asha.token, "DELETE", msgUrl(m.id))).statusCode).toBe(403);
  });
});
