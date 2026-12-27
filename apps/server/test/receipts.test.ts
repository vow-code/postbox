import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { cookie, makeApp, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
const sockets: WebSocket[] = [];
afterEach(async () => {
  sockets.forEach((s) => s.close());
  sockets.length = 0;
  await t?.app.close();
});

async function setup(kind: (typeof storeKinds)[number]) {
  t = await makeApp(kind);
  const asha = await signIn(t, "asha@x.io");
  const ravi = await signIn(t, "ravi@x.io");
  const eve = await signIn(t, "eve@x.io");
  const chat = (
    await t.app.inject({ method: "POST", url: "/api/chats", headers: cookie(asha.token), payload: { emails: ["ravi@x.io"] } })
  ).json();
  const send = async (body: string) =>
    (
      await t.app.inject({
        method: "POST",
        url: `/api/chats/${chat.id}/messages`,
        headers: cookie(asha.token),
        payload: { body },
      })
    ).json();
  const mark = (token: string, payload: object) =>
    t.app.inject({ method: "POST", url: `/api/chats/${chat.id}/receipts`, headers: cookie(token), payload });
  return { asha, ravi, eve, chat, send, mark };
}

describe.each(storeKinds)("receipts (%s store)", (kind) => {
  it("moves markers forward only, and reading counts as delivered", async () => {
    const { ravi, send, mark } = await setup(kind);
    const m1 = await send("one");
    const m2 = await send("two");
    const m3 = await send("three");

    expect((await mark(ravi.token, { deliveredUpTo: m3.id })).json()).toMatchObject({
      deliveredUpTo: m3.id,
      readUpTo: null,
    });
    expect((await mark(ravi.token, { readUpTo: m2.id })).json()).toMatchObject({ deliveredUpTo: m3.id, readUpTo: m2.id });
    // An older marker (e.g. from a slow request) never moves it back.
    expect((await mark(ravi.token, { readUpTo: m1.id, deliveredUpTo: m1.id })).json()).toMatchObject({
      deliveredUpTo: m3.id,
      readUpTo: m2.id,
    });
  });

  it("puts every member's markers in the chat, for drawing ticks", async () => {
    const { asha, ravi, send, mark } = await setup(kind);
    const m1 = await send("hello");
    await mark(ravi.token, { readUpTo: m1.id });
    const [chat] = (await t.app.inject({ method: "GET", url: "/api/chats", headers: cookie(asha.token) })).json();
    const raviReceipt = chat.receipts.find((r: { userId: string }) => r.userId === ravi.user.id);
    expect(raviReceipt).toEqual({ userId: ravi.user.id, deliveredUpTo: m1.id, readUpTo: m1.id });
    expect(chat.receipts).toHaveLength(2);
  });

  it("tells the sender live when their message is read, once", async () => {
    const { asha, ravi, send, mark } = await setup(kind);
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (t.app.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: cookie(asha.token) });
    sockets.push(ws);
    const events: Array<{ type: string; receipt?: { readUpTo: string } }> = [];
    ws.on("message", (d) => events.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once("message", r));

    const m1 = await send("seen?");
    await mark(ravi.token, { readUpTo: m1.id });
    await mark(ravi.token, { readUpTo: m1.id }); // no change, no second event
    await new Promise((r) => setTimeout(r, 150));
    const receipts = events.filter((e) => e.type === "receipt.updated");
    expect(receipts).toHaveLength(1);
    expect(receipts[0]!.receipt!.readUpTo).toBe(m1.id);
  });

  it("refuses markers for other chats or made-up ids, and outsiders", async () => {
    const { ravi, eve, send, mark } = await setup(kind);
    const m1 = await send("x");
    expect((await mark(ravi.token, { readUpTo: "msg_zzzzzzzzzzzzz" })).statusCode).toBe(400);
    expect((await mark(ravi.token, {})).statusCode).toBe(400);
    expect((await mark(eve.token, { readUpTo: m1.id })).statusCode).toBe(404);
  });
});
