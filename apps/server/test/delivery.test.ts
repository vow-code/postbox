import { randomUUID } from "node:crypto";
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
  const chat = (
    await t.app.inject({ method: "POST", url: "/api/chats", headers: cookie(asha.token), payload: { emails: ["ravi@x.io"] } })
  ).json();
  const send = (token: string, body: string, clientId?: string, chatId = chat.id) =>
    t.app.inject({
      method: "POST",
      url: `/api/chats/${chatId}/messages`,
      headers: cookie(token),
      payload: { body, ...(clientId ? { clientId } : {}) },
    });
  const history = async () =>
    (await t.app.inject({ method: "GET", url: `/api/chats/${chat.id}/messages`, headers: cookie(asha.token) })).json();
  return { asha, ravi, chat, send, history };
}

describe.each(storeKinds)("idempotent sending (%s store)", (kind) => {
  it("saves a retried send once and returns the original message", async () => {
    const { asha, send, history } = await setup(kind);
    const clientId = randomUUID();
    const first = await send(asha.token, "Are you free tonight?", clientId);
    const retry = await send(asha.token, "Are you free tonight?", clientId);
    expect(first.statusCode).toBe(201);
    expect(retry.statusCode).toBe(200);
    expect(retry.json().id).toBe(first.json().id);
    expect(retry.json().clientId).toBe(clientId);
    expect(await history()).toHaveLength(1);
  });

  it("handles the same send arriving twice at the same moment", async () => {
    const { asha, send, history } = await setup(kind);
    const clientId = randomUUID();
    const [a, b] = await Promise.all([send(asha.token, "hi", clientId), send(asha.token, "hi", clientId)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 201]);
    expect(a.json().id).toBe(b.json().id);
    expect(await history()).toHaveLength(1);
  });

  it("delivers a retried message to other devices only once", async () => {
    const { asha, ravi, send } = await setup(kind);
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (t.app.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: cookie(ravi.token) });
    sockets.push(ws);
    const events: Array<{ type: string }> = [];
    ws.on("message", (d) => events.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once("message", r));

    const clientId = randomUUID();
    await send(asha.token, "once", clientId);
    await send(asha.token, "once", clientId);
    await new Promise((r) => setTimeout(r, 150));
    expect(events.filter((e) => e.type === "message.created")).toHaveLength(1);
  });

  it("keeps different senders' ids separate, and plain sends without an id still work", async () => {
    const { asha, ravi, send, history } = await setup(kind);
    const clientId = randomUUID();
    expect((await send(asha.token, "from asha", clientId)).statusCode).toBe(201);
    expect((await send(ravi.token, "from ravi", clientId)).statusCode).toBe(201);
    expect((await send(asha.token, "no id")).statusCode).toBe(201);
    expect((await send(asha.token, "no id")).statusCode).toBe(201);
    expect(await history()).toHaveLength(4);
  });

  it("rejects ids that aren't UUIDs", async () => {
    const { asha, send } = await setup(kind);
    expect((await send(asha.token, "x", "not-a-uuid")).statusCode).toBe(400);
  });
});
