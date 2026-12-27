import { afterEach, describe, expect, it } from "vitest";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";
import { closeSockets, connect, listen } from "./socket.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => {
  closeSockets();
  await t?.app.close();
});

/** Two people who share a chat, ready for socket tests. */
async function pair(kind: (typeof storeKinds)[number], presenceGraceMs = 0) {
  t = await makeApp(kind, { presenceGraceMs });
  const port = await listen(t.app);
  const asha = await signIn(t, "asha@x.io");
  const ravi = await signIn(t, "ravi@x.io");
  const chat = (
    await t.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })
  ).json();
  return { port, asha, ravi, chat };
}

const presenceOf = async (token: string) =>
  (await t.app.inject({ method: "GET", url: "/api/presence", headers: bearer(token) })).json();

describe.each(storeKinds)("presence (%s store)", (kind) => {
  it("tells contacts when someone comes online and goes offline, with last seen", async () => {
    const { port, asha, ravi } = await pair(kind);
    const a = connect(port, asha.token);
    await a.next("hello");

    const r = connect(port, ravi.token);
    await r.next("hello");
    const cameOnline = await a.next("presence.updated");
    expect(cameOnline.presence).toEqual({ userId: ravi.user.id, online: true, lastSeenAt: null });
    expect(await presenceOf(asha.token)).toEqual([{ userId: ravi.user.id, online: true, lastSeenAt: null }]);

    r.ws.close();
    const wentOffline = await a.next("presence.updated");
    expect(wentOffline.presence.online).toBe(false);
    expect(Date.parse(wentOffline.presence.lastSeenAt!)).toBeGreaterThan(Date.now() - 5000);

    // Last seen is stored, so it survives in the API answer.
    const [listed] = await presenceOf(asha.token);
    expect(listed).toEqual(wentOffline.presence);
  });

  it("stays online while any of a person's tabs is open", async () => {
    const { port, asha, ravi } = await pair(kind);
    const a = connect(port, asha.token);
    await a.next("hello");
    const phone = connect(port, ravi.token);
    const laptop = connect(port, ravi.token);
    await Promise.all([phone.next("hello"), laptop.next("hello")]);
    await a.next("presence.updated"); // online once, not twice
    expect(await a.none("presence.updated")).toBe(true);

    phone.ws.close();
    expect(await a.none("presence.updated")).toBe(true);
    expect((await presenceOf(asha.token))[0].online).toBe(true);

    laptop.ws.close();
    expect((await a.next("presence.updated")).presence.online).toBe(false);
  });

  it("doesn't flash offline when a connection drops and comes straight back", async () => {
    const { port, asha, ravi } = await pair(kind, 400);
    const a = connect(port, asha.token);
    await a.next("hello");
    const r1 = connect(port, ravi.token);
    await r1.next("hello");
    await a.next("presence.updated");

    r1.ws.close(); // a page reload, or Wi-Fi to mobile data
    await new Promise((resolve) => setTimeout(resolve, 100));
    const r2 = connect(port, ravi.token);
    await r2.next("hello");
    expect(await a.none("presence.updated", 600)).toBe(true);

    r2.ws.close();
    expect((await a.next("presence.updated", 2000)).presence.online).toBe(false);
  });

  it("only shares presence with people you have a chat with", async () => {
    const { port, asha } = await pair(kind);
    const stranger = await signIn(t, "zoe@x.io");
    const a = connect(port, asha.token);
    await a.next("hello");
    const z = connect(port, stranger.token);
    await z.next("hello");
    expect(await a.none("presence.updated")).toBe(true);
    expect(await presenceOf(stranger.token)).toEqual([]);
    expect((await presenceOf(asha.token)).map((p: { userId: string }) => p.userId)).not.toContain(stranger.user.id);
  });
});

describe.each(storeKinds)("typing (%s store)", (kind) => {
  it("relays typing to the other members, not back to the typist", async () => {
    const { port, asha, ravi, chat } = await pair(kind);
    const a = connect(port, asha.token);
    const aOtherTab = connect(port, asha.token);
    const r = connect(port, ravi.token);
    await Promise.all([a.next("hello"), aOtherTab.next("hello"), r.next("hello")]);

    a.send({ type: "typing", chatId: chat.id });
    expect(await r.next("typing")).toEqual({ type: "typing", chatId: chat.id, userId: asha.user.id });
    expect(await aOtherTab.none("typing")).toBe(true);
  });

  it("throttles repeats and ignores chats you're not in, and bad frames", async () => {
    const { port, asha, ravi, chat } = await pair(kind);
    const stranger = await signIn(t, "zoe@x.io");
    const a = connect(port, asha.token);
    const r = connect(port, ravi.token);
    const z = connect(port, stranger.token);
    await Promise.all([a.next("hello"), r.next("hello"), z.next("hello")]);

    for (let i = 0; i < 5; i++) a.send({ type: "typing", chatId: chat.id });
    await r.next("typing");
    expect(await r.none("typing")).toBe(true); // four were dropped

    z.send({ type: "typing", chatId: chat.id }); // not a member
    z.send("not json");
    z.send({ type: "typing" });
    z.send({ type: "delete-everything", chatId: chat.id });
    expect(await r.none("typing")).toBe(true);
    // The bad frames didn't cost the stranger their connection.
    expect(z.ws.readyState).toBe(z.ws.OPEN);
  });
});
