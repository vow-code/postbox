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
  const zoe = await signIn(t, "zoe@x.io");
  const req = (token: string, method: string, url: string, payload?: object) =>
    t.app.inject({ method: method as "GET", url, headers: bearer(token), payload });
  const startChat = (token: string, emails: string[], name?: string) => req(token, "POST", "/api/chats", { emails, name });
  const say = (token: string, chatId: string, body: string) => req(token, "POST", `/api/chats/${chatId}/messages`, { body });
  return { asha, ravi, zoe, req, startChat, say };
}

describe.each(storeKinds)("blocking (%s store)", (kind) => {
  it("stops messages both ways in the direct chat, live, until unblocked", async () => {
    const { asha, ravi, req, startChat, say } = await setUp(kind);
    const chat = (await startChat(asha.token, ["ravi@x.io"])).json();
    expect((await say(ravi.token, chat.id, "hi")).statusCode).toBe(201);

    const port = await listen(t.app);
    const raviTab = connect(port, ravi.token);
    await raviTab.next("hello");
    expect((await req(asha.token, "PUT", `/api/blocks/${ravi.user.id}`)).statusCode).toBe(204);
    expect((await raviTab.next("chat.updated")).chat).toMatchObject({ id: chat.id, canSend: false, blockedByYou: false });

    expect((await say(ravi.token, chat.id, "hello?")).statusCode).toBe(403);
    expect((await say(asha.token, chat.id, "bye")).json().error).toMatch(/Unblock/);
    const mine = (await req(asha.token, "GET", "/api/chats")).json()[0];
    expect(mine).toMatchObject({ blockedByYou: true, canSend: false });
    expect((await req(asha.token, "GET", "/api/blocks")).json().map((u: { id: string }) => u.id)).toEqual([ravi.user.id]);

    await req(asha.token, "DELETE", `/api/blocks/${ravi.user.id}`);
    expect((await say(ravi.token, chat.id, "back")).statusCode).toBe(201);
    expect((await req(asha.token, "GET", "/api/blocks")).json()).toEqual([]);
  });

  it("stops new chats and group adds without revealing the block, and hides presence", async () => {
    const { asha, ravi, zoe, req, startChat } = await setUp(kind);
    await req(asha.token, "PUT", `/api/blocks/${ravi.user.id}`);
    const direct = await startChat(ravi.token, ["asha@x.io"]);
    expect(direct.statusCode).toBe(403);
    expect(direct.json().error).not.toMatch(/block/i);
    expect((await startChat(ravi.token, ["asha@x.io", "zoe@x.io"], "Trip")).statusCode).toBe(403);
    const group = (await startChat(zoe.token, ["ravi@x.io"], "Trip")).json();
    // Zoe can add Asha, but Ravi (blocked by Asha) can't.
    expect((await req(zoe.token, "POST", `/api/chats/${group.id}/members`, { to: ["asha@x.io"] })).statusCode).toBe(200);
    // Groups still work for everyone in them.
    expect((await req(ravi.token, "POST", `/api/chats/${group.id}/messages`, { body: "hi all" })).statusCode).toBe(201);
    // Ravi shares a group with Asha now, but can't see her online status.
    const presence = (await req(ravi.token, "GET", "/api/presence")).json();
    expect(presence.map((p: { userId: string }) => p.userId)).not.toContain(asha.user.id);
    expect((await startChat(asha.token, ["ravi@x.io"])).json().error).toMatch(/Unblock/);
  });

  it("can't block yourself or nobody", async () => {
    const { asha, req } = await setUp(kind);
    expect((await req(asha.token, "PUT", `/api/blocks/${asha.user.id}`)).statusCode).toBe(400);
    expect((await req(asha.token, "PUT", "/api/blocks/usr_nope")).statusCode).toBe(404);
  });
});

describe.each(storeKinds)("who can message you (%s store)", (kind) => {
  it("contacts only: strangers can't start chats or add you, people you talk to can", async () => {
    const { asha, ravi, zoe, req, startChat } = await setUp(kind);
    await startChat(asha.token, ["ravi@x.io"]); // Asha and Ravi already talk
    const me = (await req(asha.token, "PUT", "/api/me/privacy", { whoCanMessage: "contacts" })).json();
    expect(me.whoCanMessage).toBe("contacts");
    expect((await startChat(zoe.token, ["asha@x.io"])).statusCode).toBe(403);
    expect((await startChat(zoe.token, ["asha@x.io", "ravi@x.io"], "Party")).statusCode).toBe(403);
    expect((await startChat(ravi.token, ["asha@x.io", "zoe@x.io"], "Trip")).statusCode).toBe(201);
    // Now Zoe shares a group with Asha, so she counts as a contact.
    expect((await startChat(zoe.token, ["asha@x.io"])).statusCode).toBe(201);
    expect((await req(asha.token, "PUT", "/api/me/privacy", { whoCanMessage: "nobody" })).statusCode).toBe(400);
  });
});

describe.each(storeKinds)("reports (%s store)", (kind) => {
  it("saves the report with the person's recent messages and blocks them", async () => {
    const { asha, ravi, req, startChat, say } = await setUp(kind);
    const chat = (await startChat(asha.token, ["ravi@x.io"])).json();
    for (const body of ["buy now", "cheap pills", "click this"]) await say(ravi.token, chat.id, body);
    await say(asha.token, chat.id, "stop");
    const res = await req(asha.token, "POST", "/api/reports", { userId: ravi.user.id, chatId: chat.id, reason: "spam", note: "Keeps sending ads" });
    expect(res.statusCode).toBe(201);
    expect(res.json().blocked).toBe(true);
    const [report] = await t.ctx.store.listReports(5);
    expect(report).toMatchObject({ reporterId: asha.user.id, reportedId: ravi.user.id, reason: "spam", note: "Keeps sending ads" });
    expect(report!.evidence.map((e) => e.body)).toEqual(["buy now", "cheap pills", "click this"]);
    expect((await say(ravi.token, chat.id, "hello?")).statusCode).toBe(403);
  });

  it("can report without blocking, and only about chats you're in", async () => {
    const { asha, ravi, zoe, req, startChat } = await setUp(kind);
    const chat = (await startChat(asha.token, ["ravi@x.io"])).json();
    expect((await req(asha.token, "POST", "/api/reports", { userId: ravi.user.id, reason: "other", block: false })).json().blocked).toBe(false);
    expect((await req(asha.token, "GET", "/api/blocks")).json()).toEqual([]);
    expect((await req(zoe.token, "POST", "/api/reports", { userId: ravi.user.id, chatId: chat.id, reason: "spam" })).statusCode).toBe(404);
    expect((await req(asha.token, "POST", "/api/reports", { userId: asha.user.id, reason: "spam" })).statusCode).toBe(400);
  });
});

describe("report notices", () => {
  it("emails a short notice, without the messages, when REPORTS_EMAIL is set", async () => {
    t = await makeApp("memory", { env: { REPORTS_EMAIL: "safety@postbox.dev" } });
    const asha = await signIn(t, "asha@x.io");
    const ravi = await signIn(t, "ravi@x.io");
    const chat = (await t.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })).json();
    await t.app.inject({ method: "POST", url: `/api/chats/${chat.id}/messages`, headers: bearer(ravi.token), payload: { body: "secret insult" } });
    await t.app.inject({ method: "POST", url: "/api/reports", headers: bearer(asha.token), payload: { userId: ravi.user.id, chatId: chat.id, reason: "harassment" } });
    const notice = t.mailer.list().find((m) => m.to === "safety@postbox.dev");
    expect(notice?.subject).toBe("Postbox report: harassment");
    expect(notice?.text).toContain("Messages copied: 1");
    expect(notice?.text).not.toContain("secret insult");
  });
});
