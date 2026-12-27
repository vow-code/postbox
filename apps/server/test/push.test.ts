import { createECDH, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { generateRequestDetails } from "web-push";
import { type Sender, vapidKeys } from "../src/push/push.js";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";
import { closeSockets, connect, listen } from "./socket.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => {
  closeSockets();
  await t?.app.close();
});

/** A browser's subscription keys, as PushManager would make them. */
function browserKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
}

describe("VAPID keys", () => {
  it("derives a stable P-256 key pair from the server secret", () => {
    const a = vapidKeys("secret-one-0123456789", "mailto:x@y.z");
    expect(vapidKeys("secret-one-0123456789", "mailto:x@y.z")).toEqual(a);
    expect(Buffer.from(a.publicKey, "base64url")).toHaveLength(65);
    expect(vapidKeys("secret-two-0123456789", "mailto:x@y.z").publicKey).not.toBe(a.publicKey);
    expect(vapidKeys("s", "mailto:x@y.z", { publicKey: "PUB", privateKey: "PRIV" })).toEqual({ publicKey: "PUB", privateKey: "PRIV", subject: "mailto:x@y.z" });
  });
});

describe.each(storeKinds)("push notifications (%s store)", (kind) => {
  async function setUp() {
    const sent: { endpoint: string; payload: unknown }[] = [];
    let status = 201;
    const pushSender: Sender = async (sub, payload) => {
      if (status >= 400) throw Object.assign(new Error("push service said no"), { statusCode: status });
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
      return { statusCode: status };
    };
    t = await makeApp(kind, { pushSender });
    const asha = await signIn(t, "asha@x.io");
    const ravi = await signIn(t, "ravi@x.io");
    const req = (token: string, method: string, url: string, payload?: object) =>
      t.app.inject({ method: method as "GET", url, headers: bearer(token), payload });
    const endpoint = "https://push.example.com/send/abc123";
    expect((await req(ravi.token, "POST", "/api/push/subscriptions", { endpoint, keys: browserKeys() })).statusCode).toBe(204);
    const settle = () => new Promise((r) => setTimeout(r, 50));
    return { asha, ravi, req, sent, endpoint, settle, setStatus: (s: number) => (status = s) };
  }

  it("notifies people who are away, with who and what, and not people with the app open", async () => {
    const { asha, ravi, req, sent, endpoint, settle } = await setUp();
    const chat = (await req(asha.token, "POST", "/api/chats", { emails: ["ravi@x.io"] })).json();
    await req(asha.token, "POST", `/api/chats/${chat.id}/messages`, { body: "Dinner at 8?" });
    await settle();
    expect(sent).toEqual([{ endpoint, payload: { title: "asha", body: "Dinner at 8?", chatId: chat.id, tag: chat.id } }]);

    const port = await listen(t.app);
    const tab = connect(port, ravi.token);
    await tab.next("hello");
    await req(asha.token, "POST", `/api/chats/${chat.id}/messages`, { body: "still there?" });
    await settle();
    expect(sent).toHaveLength(1); // Ravi saw it live
  });

  it("names the group and the sender in group chats, and drops subscriptions the browser gave up", async () => {
    const { asha, req, sent, settle, setStatus } = await setUp();
    const group = (await req(asha.token, "POST", "/api/chats", { emails: ["ravi@x.io"], name: "Goa trip" })).json();
    await req(asha.token, "POST", `/api/chats/${group.id}/messages`, { body: "Tickets booked" });
    await settle();
    expect(sent.at(-1)!.payload).toMatchObject({ title: "Goa trip", body: "asha: Tickets booked" });

    setStatus(410);
    await req(asha.token, "POST", `/api/chats/${group.id}/messages`, { body: "?" });
    await settle();
    expect(await t.ctx.store.listPushSubscriptions([group.members.find((m: { id: string; displayName: string }) => m.displayName === "ravi").id])).toEqual([]);
  });

  it("only accepts https endpoints, and lets you turn a device off", async () => {
    const { ravi, req, endpoint } = await setUp();
    expect((await req(ravi.token, "POST", "/api/push/subscriptions", { endpoint: "http://evil.test/x", keys: browserKeys() })).statusCode).toBe(400);
    expect((await req(ravi.token, "DELETE", "/api/push/subscriptions", { endpoint })).statusCode).toBe(204);
    expect(await t.ctx.store.listPushSubscriptions([ravi.user.id])).toEqual([]);
    const key = (await t.app.inject({ url: "/api/push/key" })).json().publicKey;
    expect(key).toBe(t.ctx.push.vapid.publicKey);
  });
});

describe("Web Push request", () => {
  it("is encrypted and VAPID-signed (checked without the network)", () => {
    const vapid = vapidKeys("secret-0123456789abcdef", "mailto:ops@postbox.dev");
    const details = generateRequestDetails({ endpoint: "https://push.example.com/send/1", keys: browserKeys() }, "secret plans", {
      vapidDetails: vapid,
      TTL: 3600,
    });
    expect(details.method).toBe("POST");
    expect(details.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(String(details.headers.Authorization)).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    expect(String(details.headers.Authorization)).toContain(`k=${vapid.publicKey}`);
    expect(details.headers.TTL).toBe(3600);
    expect(Buffer.from(details.body as Buffer).includes(Buffer.from("secret plans"))).toBe(false);
  });
});
