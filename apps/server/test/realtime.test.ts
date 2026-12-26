import type { AddressInfo } from "node:net";
import type { ServerEvent } from "@postbox/shared";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
const sockets: WebSocket[] = [];
afterEach(async () => {
  sockets.forEach((s) => s.close());
  sockets.length = 0;
  await t?.app.close();
});

/** Opens a socket and collects events; `next(type)` waits for the next one of that type. */
function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: `postbox_session=${token}` } });
  sockets.push(ws);
  const events: ServerEvent[] = [];
  const waiters: Array<() => void> = [];
  ws.on("message", (data) => {
    events.push(JSON.parse(String(data)));
    waiters.splice(0).forEach((w) => w());
  });
  const next = <K extends ServerEvent["type"]>(type: K) =>
    new Promise<Extract<ServerEvent, { type: K }>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), 2000);
      const check = () => {
        const i = events.findIndex((e) => e.type === type);
        if (i >= 0) {
          clearTimeout(timer);
          resolve(events.splice(i, 1)[0] as Extract<ServerEvent, { type: K }>);
        } else waiters.push(check);
      };
      check();
    });
  return { ws, next };
}

describe.each(storeKinds)("realtime delivery (%s store)", (kind) => {
  it("pushes new chats and messages to every member's open sockets", async () => {
    t = await makeApp(kind);
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (t.app.server.address() as AddressInfo).port;

    const asha = await signIn(t, "asha@x.io");
    const ravi = await signIn(t, "ravi@x.io");
    const raviPhone = connect(port, ravi.token);
    const raviLaptop = connect(port, ravi.token);
    await raviPhone.next("hello");
    await raviLaptop.next("hello");

    const chat = (
      await t.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })
    ).json();
    expect((await raviPhone.next("chat.created")).chat.id).toBe(chat.id);

    await t.app.inject({
      method: "POST",
      url: `/api/chats/${chat.id}/messages`,
      headers: bearer(asha.token),
      payload: { body: "Are you free tonight?" },
    });
    const [onPhone, onLaptop] = await Promise.all([raviPhone.next("message.created"), raviLaptop.next("message.created")]);
    expect(onPhone.message.body).toBe("Are you free tonight?");
    expect(onLaptop.message.id).toBe(onPhone.message.id);
  });

  it("closes sockets that don't carry a valid token", async () => {
    t = await makeApp(kind);
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (t.app.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: "postbox_session=forged" } });
    sockets.push(ws);
    const code = await new Promise<number>((resolve) => ws.on("close", (c) => resolve(c)));
    expect(code).toBe(4401);
  });
});
